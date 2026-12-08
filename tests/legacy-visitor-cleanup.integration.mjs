import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";

test("旧库按明确账号清理并迁移，新库可初始化站长", { timeout: 120000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lawson-105-"));
  const project = `lawson-105-${randomUUID().slice(0, 8)}`;
  const file = join(dir, "compose.yaml");
  writeFileSync(file, `services:\n  postgres:\n    image: postgres:18-alpine\n    environment:\n      POSTGRES_USER: test\n      POSTGRES_PASSWORD: test\n      POSTGRES_DB: test\n    ports:\n      - "127.0.0.1::5432"\n    healthcheck:\n      test: [CMD-SHELL, "pg_isready -U test -d test"]\n      interval: 1s\n      timeout: 1s\n      retries: 20\n`);
  const args = ["compose", "-p", project, "-f", file];
  const run = (cmd, argv, options = {}) => execFileSync(cmd, argv, { encoding: "utf8", timeout: 60000, ...options });
  let db;
  let server;
  t.after(async () => { try { if (server && server.exitCode === null) { server.kill("SIGTERM"); await new Promise((resolve) => server.once("exit", resolve)); } await db?.end(); run("docker", [...args, "down", "-v"]); } finally { rmSync(dir, { recursive: true, force: true }); } });
  run("docker", [...args, "up", "-d", "--wait"]);
  const address = run("docker", [...args, "port", "postgres", "5432"]).trim();
  const env = { ...process.env, DATABASE_URL: `postgresql://test:test@${address}/test`, ADMIN_EMAILS: "OWNER@example.test,second@example.test" };
  db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  for (const migration of readdirSync("prisma/migrations").filter((name) => /^2026/.test(name) && !name.includes("retire_visitor_records")).sort()) {
    await db.query(readFileSync(join("prisma/migrations", migration, "migration.sql"), "utf8"));
    run("pnpm", ["exec", "prisma", "migrate", "resolve", "--applied", migration], { env });
  }
  run("node", ["scripts/owner-password.mjs", "owner@example.test"], { env, input: "password-for-owner\n" });
  await db.query(`INSERT INTO "user" (id, name, email, "updatedAt") VALUES ('visitor', '访客', 'visitor@example.test', now()), ('unknown', '未知', 'unknown@example.test', now()), ('password-user', '密码账号', 'password@example.test', now()), ('owner-google', '白名单', 'SECOND@example.test', now()), ('visitor-after', '另一访客', 'after@example.test', now())`);
  await db.query(`INSERT INTO account (id, "accountId", "providerId", "userId", password, "updatedAt") VALUES ('visitor-google', 'visitor', 'google', 'visitor', NULL, now()), ('other-credential', 'password-user', 'credential', 'password-user', 'hash', now())`);
  await db.query(`INSERT INTO session (id, token, "userId", "expiresAt", "updatedAt") VALUES ('visitor-session', 'visitor-token', 'visitor', now() + interval '1 day', now())`);
  await db.query(`INSERT INTO "Article" (id, title, "updatedAt") VALUES ('article', '保留文章', now()); INSERT INTO "Project" (id, slug, name, description, "updatedAt") VALUES ('project', 'project', '保留作品', '描述', now()); INSERT INTO "SiteSetting" (id, "heroIntroduction", "updatedAt") VALUES (1, '保留设置', now()); INSERT INTO "ArticleVisit" (id, "visitorId", "articleId") VALUES ('av', 'visitor', 'article'); INSERT INTO "ProjectVisit" (id, "visitorId", "projectId") VALUES ('pv', 'visitor', 'project')`);
  const owner = (await db.query(`SELECT id FROM "user" WHERE lower(email) = 'owner@example.test'`)).rows[0].id;
  const credential = (await db.query(`SELECT password FROM account WHERE "userId" = $1 AND "providerId" = 'credential'`, [owner])).rows[0].password;
  const cleanup = (...ids) => run("node", ["scripts/cleanup-legacy-visitors.mjs", ...ids], { env });
  assert.throws(() => cleanup(owner));
  assert.throws(() => cleanup("password-user"));
  assert.throws(() => cleanup("visitor", "owner-google"));
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor'`)).rows[0].n, 1);
  cleanup("visitor");
  cleanup("visitor");
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor'`)).rows[0].n, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM session WHERE id = 'visitor-session'`)).rows[0].n, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "user" WHERE id IN ('unknown', 'password-user')`)).rows[0].n, 2);
  run("pnpm", ["exec", "prisma", "migrate", "deploy"], { env });
  cleanup("visitor-after");
  cleanup("visitor-after");
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "user" WHERE id = 'visitor-after'`)).rows[0].n, 0);
  assert.equal((await db.query(`SELECT to_regclass('"ArticleVisit"') AS a, to_regclass('"ProjectVisit"') AS p`)).rows[0].a, null);
  assert.equal((await db.query(`SELECT to_regclass('"ProjectVisit"') AS p`)).rows[0].p, null);
  assert.equal((await db.query(`SELECT password FROM account WHERE "userId" = $1 AND "providerId" = 'credential'`, [owner])).rows[0].password, credential);
  assert.equal((await db.query(`SELECT title FROM "Article" WHERE id = 'article'`)).rows[0].title, '保留文章');
  assert.equal((await db.query(`SELECT name FROM "Project" WHERE id = 'project'`)).rows[0].name, '保留作品');
  assert.equal((await db.query(`SELECT "heroIntroduction" FROM "SiteSetting" WHERE id = 1`)).rows[0].heroIntroduction, '保留设置');
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  // Next 的测试配置必须位于工作树内，使用独立构建目录避免争用。
  const configPath = `.issue-105-${project}.json`;
  writeFileSync(configPath, readFileSync("tsconfig.json"));
  t.after(() => { rmSync(configPath, { force: true }); rmSync(`.next/${project}`, { recursive: true, force: true }); });
  server = spawn("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], { env: { ...env, BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "issue-105-test-secret-at-least-32-characters", TEST_NEXT_DIST_DIR: `.next/${project}`, TEST_NEXT_TSCONFIG_PATH: configPath, NEXT_TELEMETRY_DISABLED: "1" }, stdio: "ignore" });
  let ready = false;
  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) throw new Error("隔离服务器提前退出");
    try { if ((await fetch(`${origin}/api/auth/get-session`)).ok) { ready = true; break; } } catch {}
    await delay(250);
  }
  assert.ok(ready, "隔离服务器启动超时");
  const login = await fetch(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ email: "owner@example.test", password: "password-for-owner" }) });
  assert.equal(login.status, 200, await login.text());
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(`${origin}/admin`, { headers: { cookie }, redirect: "manual" })).status, 200);
  run("docker", [...args, "exec", "-T", "postgres", "createdb", "-U", "test", "fresh"]);
  const freshEnv = { ...env, DATABASE_URL: `postgresql://test:test@${address}/fresh` };
  run("pnpm", ["exec", "prisma", "migrate", "deploy"], { env: freshEnv });
  run("node", ["scripts/owner-password.mjs", "owner@example.test"], { env: freshEnv, input: "fresh-password\n" });
  const fresh = new pg.Client({ connectionString: freshEnv.DATABASE_URL });
  await fresh.connect();
  try { assert.equal((await fresh.query(`SELECT count(*)::int AS n FROM account WHERE "providerId" = 'credential'`)).rows[0].n, 1); } finally { await fresh.end(); }
});
