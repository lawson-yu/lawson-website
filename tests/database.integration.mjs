import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "pg";
import "./register-paths.mjs";
import { seedDemoDatabase } from "../prisma/seed.ts";

const { getPrisma } = await import("../src/server/db.ts");
const {
  ARTICLES_CACHE_TAG,
  PROJECTS_CACHE_TAG,
  deleteContent,
  queryAdminContentPage,
  updateFeaturedContentRank,
  withdrawContent,
} = await import("../src/server/content-lifecycle.ts");
const { VISITOR_RECORDS_CACHE_TAG } = await import("../src/server/visitors.ts");
const root = dirname(dirname(fileURLToPath(import.meta.url)));
// pg 按进程时区解析无时区时间，统一为 Prisma 使用的 UTC。
process.env.TZ = "UTC";

const integrationName = process.env.TEST_ARTICLES_HTTP_ONLY === "1"
  ? "独立文章 HTTP 流程使用临时数据库与页面服务器"
  : "临时数据库可以迁移、重复 seed、备份并恢复全部作品";

test(integrationName, { timeout: 120_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "lawson-database-test-"));
  const composeFile = join(directory, "compose.yaml");
  const envFile = join(directory, ".env.test");
  const backupDirectory = join(directory, "backups", "postgres archive\n测试");
  const backupScript = join(root, "scripts", "backup-postgres.sh");
  const project = `lawson-test-${randomUUID().slice(0, 8)}`;
  const env = {
    ...process.env,
    BACKUP_DIR: backupDirectory,
    BACKUP_RETENTION: "2",
    COS_ALIAS: "",
  };
  const options = { cwd: root, env, encoding: "utf8", timeout: 30_000 };
  const compose = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
  const backup = () => execFileSync("bash", [
    "-c", 'source "$1"; shift; backup_postgres docker "$@"', "bash", backupScript, ...compose,
  ], options);
  let prisma;
  let restored;
  const originalUrl = process.env.DATABASE_URL;
  t.after(async () => {
    try {
      await restored?.end();
      await prisma?.$disconnect();
    } finally {
      try {
        execFileSync("docker", [...compose, "down", "-v"], options);
      } finally {
        rmSync(directory, { recursive: true, force: true });
        if (originalUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalUrl;
      }
    }
  });

  writeFileSync(envFile, "");
  writeFileSync(composeFile, `services:
  postgres:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: test
    ports:
      - "127.0.0.1::5432"
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
`);
  execFileSync("docker", [...compose, "up", "-d", "--wait", "postgres"], options);
  const address = execFileSync("docker", [...compose, "port", "postgres", "5432"], options).trim();
  env.DATABASE_URL = `postgresql://test:test@${address}/test`;
  process.env.DATABASE_URL = env.DATABASE_URL;

  for (const migration of ["20261106214211_init", "20261125225222_add_site_settings"]) {
    const database = new Client({ connectionString: env.DATABASE_URL });
    await database.connect();
    try {
      await database.query(readFileSync(join(root, "prisma", "migrations", migration, "migration.sql"), "utf8"));
    } finally {
      await database.end();
    }
    execFileSync("pnpm", ["exec", "prisma", "migrate", "resolve", "--applied", migration], options);
  }
  const legacyDatabase = new Client({ connectionString: env.DATABASE_URL });
  const legacyIntroduction = "  原文介绍\n保留换行  ";
  await legacyDatabase.connect();
  await legacyDatabase.query('INSERT INTO "SiteSetting" ("updatedAt") VALUES (CURRENT_TIMESTAMP)');
  const heroMigration = readFileSync(
    join(root, "prisma", "migrations", "20261202164638_bilingual_hero", "migration.sql"),
    "utf8",
  );
  // 回滚此轮迁移，以便用同一条设置继续验证有旧文案的情况。
  await legacyDatabase.query("BEGIN");
  try {
    await legacyDatabase.query(heroMigration);
    const { rows } = await legacyDatabase.query('SELECT "heroIntroduction", "heroIntroductionEn" FROM "SiteSetting"');
    assert.deepEqual(rows, [{ heroIntroduction: null, heroIntroductionEn: null }]);
  } finally {
    await legacyDatabase.query("ROLLBACK");
  }
  await legacyDatabase.query('UPDATE "SiteSetting" SET "heroIntroduction" = $1 WHERE "id" = 1', [legacyIntroduction]);
  await legacyDatabase.query(
    `INSERT INTO "Project" ("id", "slug", "name", "description", "url", "featured", "createdAt", "updatedAt")
     VALUES
       ('legacy-external', 'legacy-external', '旧外链作品', '保留既有外部作品。', 'https://legacy.example/work', true, '2025-03-04T05:06:07Z', '2025-03-04T05:06:07Z'),
       ('legacy-internal', 'legacy-internal', '未完成作品', '缺少公开入口的旧作品。', null, false, '2025-04-05T06:07:08Z', '2025-04-05T06:07:08Z'),
       ('legacy-http-external', 'legacy-http-external', '旧 HTTP 外链作品', '保留有效 HTTP 作品。', 'http://legacy-http.example/work', false, '2025-04-06T06:07:08Z', '2025-04-06T06:07:08Z'),
       ('legacy-spaced-url', 'legacy-spaced-url', '含空白的旧链接', '不应公开。', 'https://legacy example.com/work', false, '2025-04-07T06:07:08Z', '2025-04-07T06:07:08Z'),
       ('legacy-no-host', 'legacy-no-host', '缺少主机的旧链接', '不应公开。', 'https:///work', false, '2025-04-08T06:07:08Z', '2025-04-08T06:07:08Z'),
       ('legacy-query-host', 'legacy-query-host', '查询串伪装主机的旧链接', '不应公开。', 'https://?target=legacy.example', false, '2025-04-09T06:07:08Z', '2025-04-09T06:07:08Z')`,

  );
  await legacyDatabase.end();

  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], options);
  prisma = getPrisma();
  const migratedSiteSetting = await prisma.siteSetting.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(migratedSiteSetting.heroIntroduction, legacyIntroduction);
  assert.equal(migratedSiteSetting.heroIntroductionEn, legacyIntroduction);

  const initializeSite = () => execFileSync("pnpm", [
    "exec", "prisma", "db", "execute", "--file", "prisma/initialize-site.sql",
  ], options);
  await prisma.siteSetting.delete({ where: { id: 1 } });
  initializeSite();
  const defaults = await prisma.siteSetting.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(defaults.heroIntroduction, "全栈工程师，喜欢把麻烦事做成好用的软件。");
  assert.equal(defaults.heroIntroductionEn, "Full-stack engineer. I like turning hassles into useful software.");
  assert.equal(defaults.contactUrl, "mailto:lawson.yu.lee@gmail.com");
  assert.deepEqual(defaults.socialLinks, [
    { name: "X", url: "https://x.com/lawson_zz", icon: "x" },
    { name: "GitHub", url: "https://github.com/lawson-yu", icon: "github" },
  ]);
  assert.equal(await prisma.article.count(), 0);
  assert.equal(await prisma.project.count(), 6);

  const savedSettings = await prisma.siteSetting.update({
    where: { id: 1 },
    data: { heroIntroduction: legacyIntroduction, heroIntroductionEn: null, contactUrl: null, socialLinks: [] },
  });
  initializeSite();
  assert.deepEqual(await prisma.siteSetting.findUnique({ where: { id: 1 } }), savedSettings);

  await Promise.all([seedDemoDatabase(env.DATABASE_URL), seedDemoDatabase(env.DATABASE_URL)]);
  assert.deepEqual(await prisma.siteSetting.findUnique({ where: { id: 1 } }), savedSettings);

  const legacyExternal = await prisma.project.findUnique({ where: { slug: "legacy-external" } });
  assert.equal(legacyExternal.status, "PUBLISHED");
  assert.equal(legacyExternal.cardTarget, "EXTERNAL");
  assert.equal(legacyExternal.featuredRank, 1);
  assert.equal(legacyExternal.firstPublishedAt.toISOString(), "2025-03-04T05:06:07.000Z");
  assert.equal(legacyExternal.url, "https://legacy.example/work");

  const legacyInternal = await prisma.project.findUnique({ where: { slug: "legacy-internal" } });
  assert.equal(legacyInternal.status, "DRAFT");
  assert.equal(legacyInternal.cardTarget, "INTERNAL");
  assert.equal(legacyInternal.firstPublishedAt, null);

  const legacyHttpExternal = await prisma.project.findUnique({ where: { slug: "legacy-http-external" } });
  assert.equal(legacyHttpExternal.status, "PUBLISHED");
  assert.equal(legacyHttpExternal.cardTarget, "EXTERNAL");
  assert.equal(legacyHttpExternal.firstPublishedAt.toISOString(), "2025-04-06T06:07:08.000Z");
  assert.equal(legacyHttpExternal.url, "http://legacy-http.example/work");

  for (const [slug, url] of [
    ["legacy-spaced-url", "https://legacy example.com/work"],
    ["legacy-no-host", "https:///work"],
    ["legacy-query-host", "https://?target=legacy.example"],
  ]) {
    const project = await prisma.project.findUnique({ where: { slug } });
    assert.equal(project.status, "DRAFT", `${slug} 不应被迁移为公开作品`);
    assert.equal(project.cardTarget, "INTERNAL");
    assert.equal(project.firstPublishedAt, null);
    assert.equal(project.url, url, "迁移应保留原始数据以供后台修复");
  }

  const seededExternal = await prisma.project.findUnique({ where: { slug: "personal-website" } });
  assert.equal(seededExternal.status, "PUBLISHED");
  assert.equal(seededExternal.cardTarget, "EXTERNAL");
  assert.equal(seededExternal.type, "个人网站");
  assert.equal(seededExternal.featuredRank, 1);

  const seededInternal = await prisma.project.findUnique({ where: { slug: "side-project" } });
  assert.equal(seededInternal.status, "DRAFT");
  assert.equal(seededInternal.cardTarget, "INTERNAL");
  assert.equal(seededInternal.firstPublishedAt, null);

  const authUserId = `auth-${randomUUID()}`;
  const authSessionToken = randomUUID();
  await prisma.user.create({
    data: {
      id: authUserId,
      name: "隔离测试账号",
      email: `${authUserId}@example.test`,
      emailVerified: true,
      sessions: {
        create: {
          id: `session-${randomUUID()}`,
          token: authSessionToken,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      },
    },
  });
  assert.equal(
    (await prisma.session.findUnique({ where: { token: authSessionToken } }))?.userId,
    authUserId,
  );
  await prisma.user.delete({ where: { id: authUserId } });
  assert.equal(await prisma.session.count({ where: { token: authSessionToken } }), 0);

  const siteSetting = await prisma.siteSetting.update({
    where: { id: 1 },
    data: {
      contactUrl: "mailto:hello@example.com",
      socialLinks: [
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
        { name: "个人主页", url: "https://example.com", icon: "link" },
      ],
    },
  });
  assert.equal(siteSetting.heroIntroduction, legacyIntroduction);
  assert.deepEqual(siteSetting.socialLinks, [
    { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
    { name: "个人主页", url: "https://example.com", icon: "link" },
  ]);
  await prisma.siteSetting.update({
    where: { id: 1 },
    data: { socialLinks: [
      { name: "个人主页", url: "https://example.com", icon: "link" },
      { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
    ] },
  });
  assert.equal(await prisma.siteSetting.count(), 1);
  assert.deepEqual(
    (await prisma.siteSetting.findUnique({ where: { id: 1 } }))?.socialLinks,
    [
      { name: "个人主页", url: "https://example.com", icon: "link" },
      { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
    ],
  );
  await assert.rejects(prisma.siteSetting.create({ data: { id: 2 } }));

  const projects = await prisma.project.findMany({ orderBy: { slug: "asc" } });
  assert.deepEqual(projects.map((project) => project.slug), [
    "demo-field-notes", "demo-interface-atlas", "demo-reading-room", "legacy-external", "legacy-http-external",
    "legacy-internal", "legacy-no-host", "legacy-query-host", "legacy-spaced-url", "open-source-tool", "personal-website", "side-project",
  ]);
  assert.equal(await prisma.article.count(), 7, "重复导入不应增加演示文章");
  const incompleteArticle = await prisma.article.create({ data: { title: "未完成的草稿" } });
  assert.equal(incompleteArticle.status, "DRAFT");
  assert.equal(incompleteArticle.slug, null);
  assert.equal(incompleteArticle.firstPublishedAt, null);

  await prisma.article.create({
    data: {
      slug: "published-article",
      title: "已发布的文章",
      excerpt: "文章摘要。",
      bodyLanguage: "zh",
      body: "## 主要内容\n\n正文中的可见内容。\n\nSetext Heading\n---",
      coverImageKey: "articles/test-cover.webp",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-20T00:00:00.000Z"),
      tags: { create: [{ name: "AI" }] },
    },
  });
  await prisma.article.create({
    data: { slug: "withdrawn-article", title: "已撤下的文章", status: "WITHDRAWN" },
  });
  await prisma.article.create({
    data: { slug: "draft-article", title: "未发布的文章", status: "DRAFT" },
  });
  await prisma.project.createMany({
    data: [
      {
        id: "published-internal-project",
        slug: "published-internal-project",
        name: "已发布作品",
        description: "验证生产进程从数据库读取作品。",
        type: "实验项目",
        body: "## 项目正文\n\n跨语言界面下的项目内容。",
        contentLanguage: "zh",
        cardTarget: "INTERNAL",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2026-11-19T00:00:00.000Z"),
      },
      {
        id: "withdrawn-internal-project",
        slug: "withdrawn-internal-project",
        name: "已撤下内链作品",
        description: "不应公开。",
        cardTarget: "INTERNAL",
        status: "WITHDRAWN",
        firstPublishedAt: new Date("2026-11-18T00:00:00.000Z"),
      },
    ],
  });
  const ownerId = `owner-${randomUUID()}`;
  const ownerSessionToken = randomUUID();
  const authSecret = "temporary-integration-secret-with-over-32-characters";
  await prisma.user.create({
    data: {
      id: ownerId,
      name: "隔离测试站长",
      email: "owner@example.test",
      emailVerified: true,
      sessions: {
        create: {
          id: `session-${randomUUID()}`,
          token: ownerSessionToken,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });
  if (process.env.SKIP_ARTICLES_HTTP !== "1") {
    const httpTestEnv = { ...options.env };
    delete httpTestEnv.NODE_TEST_CONTEXT;
    httpTestEnv.TEST_OWNER_SESSION_TOKEN = ownerSessionToken;
    httpTestEnv.TEST_AUTH_SECRET = authSecret;
    httpTestEnv.TEST_ADMIN_EMAILS = "owner@example.test";
    httpTestEnv.TEST_ARTICLE_ACTION_RESULT = join(directory, "article-action.json");
    execFileSync("node", ["--test", join(root, "tests", "articles.http.integration.mjs")], {
      ...options,
      env: httpTestEnv,
      stdio: "inherit",
      timeout: 120_000,
    });
    const actionResult = JSON.parse(readFileSync(httpTestEnv.TEST_ARTICLE_ACTION_RESULT, "utf8"));
    const actionArticle = await prisma.article.findUnique({ where: { id: actionResult.articleId } });
    assert.equal(actionArticle?.slug, actionResult.slug);
    assert.equal(actionArticle?.status, "PUBLISHED", "Server Action 应完成撤下后的再次发布");
  }
  if (process.env.TEST_ARTICLES_HTTP_ONLY === "1") return;
  await assert.rejects(prisma.$queryRaw`SELECT pg_sleep(10)`, /timeout|timed out/i);
  assert.equal(await prisma.project.count(), 14);

  // 穿过内容生命周期深模块接口验证精选排序、撤下保槽位、删除压缩、后台排序与缓存失效。
  const invalidatedBatches = [];
  const invalidate = (tags) => {
    invalidatedBatches.push([...tags]);
  };
  await prisma.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
  const lifecycleTime = new Date("2026-12-07T08:00:00.000Z");
  await prisma.article.createMany({
    data: [
      {
        id: "lifecycle-article-a",
        slug: "lifecycle-article-a",
        title: "生命周期文章 A",
        excerpt: "摘要 A",
        bodyLanguage: "zh",
        body: "正文 A",
        status: "PUBLISHED",
        firstPublishedAt: lifecycleTime,
      },
      {
        id: "lifecycle-article-b",
        slug: "lifecycle-article-b",
        title: "生命周期文章 B",
        excerpt: "摘要 B",
        bodyLanguage: "zh",
        body: "正文 B",
        status: "PUBLISHED",
        firstPublishedAt: lifecycleTime,
      },
    ],
  });
  assert.equal(await updateFeaturedContentRank("articles", "lifecycle-article-a", "add", { invalidate }), true);
  assert.equal(await updateFeaturedContentRank("articles", "lifecycle-article-b", "add", { invalidate }), true);
  assert.deepEqual(invalidatedBatches.slice(-2), [[ARTICLES_CACHE_TAG], [ARTICLES_CACHE_TAG]]);

  // 并发触发 Serializable 精选移位，确认重试保护下不会抛出 P2034 失败。
  const concurrentMove = await Promise.all([
    updateFeaturedContentRank("articles", "lifecycle-article-b", "up", { invalidate }),
    updateFeaturedContentRank("articles", "lifecycle-article-a", "down", { invalidate }),
  ]);
  assert.ok(concurrentMove.some(Boolean), "并发精选排位调整应至少成功一次且不因序列化冲突崩溃");

  // 撤下保留精选槽位，再次撤下返回 unavailable，不存在返回 notFound。
  const beforeWithdraw = await prisma.article.findUnique({ where: { id: "lifecycle-article-a" }, select: { featuredRank: true } });
  assert.equal(await withdrawContent("articles", "lifecycle-article-a", { invalidate }), "withdrawn");
  assert.equal(await withdrawContent("articles", "lifecycle-article-a", { invalidate }), "unavailable");
  assert.equal(await withdrawContent("articles", "nonexistent-article-id", { invalidate }), "notFound");
  const afterWithdraw = await prisma.article.findUnique({ where: { id: "lifecycle-article-a" }, select: { status: true, featuredRank: true } });
  assert.equal(afterWithdraw?.status, "WITHDRAWN");
  assert.equal(afterWithdraw?.featuredRank, beforeWithdraw?.featuredRank, "撤下必须保留原精选槽位");

  // 已发布内容不允许直接删除且不触发缓存失效。
  const batchesBeforeReject = invalidatedBatches.length;
  assert.equal(await deleteContent("articles", "lifecycle-article-b", { invalidate }), false);
  assert.equal(invalidatedBatches.length, batchesBeforeReject);

  // 删除已撤下且占槽位的文章：自动压缩剩余精选序号，并联动失效内容与访客记录缓存。
  assert.equal(await deleteContent("articles", "lifecycle-article-a", { invalidate }), true);
  assert.deepEqual(invalidatedBatches.at(-1), [ARTICLES_CACHE_TAG, VISITOR_RECORDS_CACHE_TAG]);
  const remainingFeatured = await prisma.article.findUnique({ where: { id: "lifecycle-article-b" }, select: { featuredRank: true } });
  assert.equal(remainingFeatured?.featuredRank, 1, "删除占槽位内容后剩余精选序号应压缩为 1");

  // 验证后台作品列表与文章列表统一使用 updatedAt desc, id desc 排序。
  await prisma.project.createMany({
    data: [
      {
        id: "lifecycle-project-a",
        slug: "lifecycle-project-a",
        name: "生命周期作品 A",
        description: "描述 A",
        cardTarget: "EXTERNAL",
        url: "https://example.test/a",
        status: "DRAFT",
        updatedAt: lifecycleTime,
      },
      {
        id: "lifecycle-project-b",
        slug: "lifecycle-project-b",
        name: "生命周期作品 B",
        description: "描述 B",
        cardTarget: "EXTERNAL",
        url: "https://example.test/b",
        status: "DRAFT",
        updatedAt: lifecycleTime,
      },
    ],
  });
  const adminProjects = await queryAdminContentPage("projects", { status: "DRAFT", selection: "ALL", page: 1 });
  const lifecycleProjectIds = adminProjects.rows
    .map((item) => item.id)
    .filter((itemId) => itemId.startsWith("lifecycle-project-"));
  assert.deepEqual(lifecycleProjectIds, ["lifecycle-project-b", "lifecycle-project-a"]);
  assert.equal(await deleteContent("projects", "lifecycle-project-a", { invalidate }), true);
  assert.equal(await deleteContent("projects", "lifecycle-project-b", { invalidate }), true);
  assert.deepEqual(invalidatedBatches.at(-1), [PROJECTS_CACHE_TAG, VISITOR_RECORDS_CACHE_TAG]);
  assert.equal(await withdrawContent("articles", "lifecycle-article-b", { invalidate }), "withdrawn");
  assert.equal(await deleteContent("articles", "lifecycle-article-b", { invalidate }), true);

  const databaseProjects = await prisma.project.findMany({ orderBy: { slug: "asc" } });
  mkdirSync(backupDirectory, { recursive: true });
  const oldDumps = ["20000101", "20010101", "20020101"].map((date) => `lawson_website-${date}T000000Z.dump`);
  for (const dump of oldDumps) writeFileSync(join(backupDirectory, dump), "旧备份测试文件");
  backup();
  const dumps = readdirSync(backupDirectory).sort();
  assert.equal(dumps.length, 2, "含空格和换行的目录中也只保留两份备份");
  assert.equal(dumps[0], oldDumps[2]);
  const archive = readFileSync(join(backupDirectory, dumps[1]));

  execFileSync("docker", [...compose, "exec", "-T", "postgres", "createdb", "-U", "test", "restored"], options);
  execFileSync("docker", [...compose, "exec", "-T", "postgres", "pg_restore", "--exit-on-error", "-U", "test", "-d", "restored"], { ...options, input: archive });
  restored = new Client({ connectionString: `postgresql://test:test@${address}/restored` });
  await restored.connect();
  const result = await restored.query('SELECT * FROM "Project" ORDER BY slug');
  assert.deepEqual(result.rows, databaseProjects, "恢复后所有作品字段必须与备份前一致");

  await restored.end();
  restored = undefined;
  await prisma.$disconnect();
  prisma = undefined;
  execFileSync("docker", [...compose, "stop", "postgres"], options);
  assert.throws(backup);
  assert.deepEqual(readdirSync(backupDirectory).sort(), dumps, "备份失败不能删除旧备份或留下临时文件");
  assert.deepEqual(readFileSync(join(backupDirectory, dumps[1])), archive);
});
