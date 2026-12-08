import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PRISMA_BIN } from "../isolated-next-project.mjs";
import { startTempPostgres, type TempPostgresHandle } from "./postgres-fixture";

describe("旧库访客账号显式清理与表结构退役迁移集成测试", () => {
  let handle: TempPostgresHandle;
  let db: Client;
  let env: NodeJS.ProcessEnv;

  const run = (cmd: string, args: string[], input?: string) =>
    execFileSync(cmd, args, {
      ...handle.execOptions,
      env,
      input,
    });

  beforeAll(async () => {
    handle = startTempPostgres({
      dirPrefix: "lawson-legacy-cleanup-",
      projectPrefix: "lawson-legacy-cleanup",
      commandTimeoutMs: 60_000,
    });
    env = {
      ...handle.env,
      DATABASE_URL: handle.databaseUrl,
      ADMIN_EMAILS: "OWNER@example.test,second@example.test",
    };
    db = new Client({ connectionString: handle.databaseUrl });
    await db.connect();
  });

  afterAll(async () => {
    try {
      await db?.end();
    } finally {
      await handle?.cleanup();
    }
  });

  test("按显式 ID 安全清理普通访客并保护白名单与密码账号，迁移后退役旧表并保留站点内容", async () => {
    const migrationsDir = join(handle.root, "prisma", "migrations");
    const preRetireMigrations = readdirSync(migrationsDir)
      .filter((name) => /^2026/.test(name) && !name.includes("retire_visitor_records"))
      .sort();

    for (const migration of preRetireMigrations) {
      await db.query(readFileSync(join(migrationsDir, migration, "migration.sql"), "utf8"));
      run(PRISMA_BIN(handle.root), ["migrate", "resolve", "--applied", migration]);
    }

    run("node", ["scripts/owner-password.mjs", "owner@example.test"], "password-for-owner\n");

    await db.query(
      `INSERT INTO "user" (id, name, email, "updatedAt") VALUES
        ('visitor', '访客', 'visitor@example.test', now()),
        ('unknown', '未知', 'unknown@example.test', now()),
        ('password-user', '密码账号', 'password@example.test', now()),
        ('owner-google', '白名单', 'SECOND@example.test', now()),
        ('visitor-after', '另一访客', 'after@example.test', now())`,
    );
    await db.query(
      `INSERT INTO account (id, "accountId", "providerId", "userId", password, "updatedAt") VALUES
        ('visitor-google', 'visitor', 'google', 'visitor', NULL, now()),
        ('other-credential', 'password-user', 'credential', 'password-user', 'hash', now())`,
    );
    await db.query(
      `INSERT INTO session (id, token, "userId", "expiresAt", "updatedAt") VALUES
        ('visitor-session', 'visitor-token', 'visitor', now() + interval '1 day', now())`,
    );
    await db.query(
      `INSERT INTO "Article" (id, title, "updatedAt") VALUES ('article', '保留文章', now());
       INSERT INTO "Project" (id, slug, name, description, "updatedAt") VALUES ('project', 'project', '保留作品', '描述', now());
       INSERT INTO "SiteSetting" (id, "heroIntroduction", "updatedAt") VALUES (1, '保留设置', now());
       INSERT INTO "ArticleVisit" (id, "visitorId", "articleId") VALUES ('av', 'visitor', 'article');
       INSERT INTO "ProjectVisit" (id, "visitorId", "projectId") VALUES ('pv', 'visitor', 'project');`,
    );

    const ownerRow = await db.query<{ id: string }>(
      `SELECT id FROM "user" WHERE lower(email) = 'owner@example.test'`,
    );
    const ownerId = ownerRow.rows[0].id;
    const ownerCredential = (
      await db.query<{ password: string }>(
        `SELECT password FROM account WHERE "userId" = $1 AND "providerId" = 'credential'`,
        [ownerId],
      )
    ).rows[0].password;

    const cleanup = (...ids: string[]) => run("node", ["scripts/cleanup-legacy-visitors.mjs", ...ids]);

    // 命中白名单或含密码的账号必须整批拒绝并回滚
    expect(() => cleanup(ownerId)).toThrow();
    expect(() => cleanup("password-user")).toThrow();
    expect(() => cleanup("visitor", "owner-google")).toThrow();
    expect(
      (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor'`))
        .rows[0].n,
    ).toBe(1);

    // 显式清理普通访客幂等且级联删除会话，未指定账号与密码账号保留
    cleanup("visitor");
    cleanup("visitor");
    expect(
      (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor'`))
        .rows[0].n,
    ).toBe(0);
    expect(
      (
        await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM session WHERE id = 'visitor-session'`,
        )
      ).rows[0].n,
    ).toBe(0);
    expect(
      (
        await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM "user" WHERE id IN ('unknown', 'password-user')`,
        )
      ).rows[0].n,
    ).toBe(2);

    // 执行最新迁移退役旧表与登录时间列
    run(PRISMA_BIN(handle.root), ["migrate", "deploy"]);

    // 迁移后仍可继续清理剩余已核对访客
    cleanup("visitor-after");
    cleanup("visitor-after");
    expect(
      (
        await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor-after'`,
        )
      ).rows[0].n,
    ).toBe(0);

    // 核对旧表与旧列已删除，站长凭证与站点内容完整保留
    const retiredTables = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('ArticleVisit', 'ProjectVisit')`,
    );
    expect(retiredTables.rowCount).toBe(0);

    const retiredColumns = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'user'
         AND column_name IN ('firstLoginAt', 'lastLoginAt')`,
    );
    expect(retiredColumns.rowCount).toBe(0);

    const keptCredential = (
      await db.query<{ password: string }>(
        `SELECT password FROM account WHERE "userId" = $1 AND "providerId" = 'credential'`,
        [ownerId],
      )
    ).rows[0]?.password;
    expect(keptCredential).toBe(ownerCredential);

    expect(
      (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "Article" WHERE id = 'article'`))
        .rows[0].n,
    ).toBe(1);
    expect(
      (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "Project" WHERE id = 'project'`))
        .rows[0].n,
    ).toBe(1);
    expect(
      (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "SiteSetting" WHERE id = 1`))
        .rows[0].n,
    ).toBe(1);
  });
});
