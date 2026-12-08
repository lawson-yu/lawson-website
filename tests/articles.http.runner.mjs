import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { seedDemoDatabase } from "../prisma/seed.ts";
import "./register-paths.mjs";
import { startTempPostgres } from "./integration/postgres-fixture.ts";

const handle = startTempPostgres({
  dirPrefix: "lawson-articles-http-test-",
  projectPrefix: "lawson-articles-http",
  commandTimeoutMs: 60_000,
});

const nextCommand = process.env.TEST_NEXT_COMMAND ?? (existsSync(join(handle.root, ".next", "BUILD_ID")) ? "start" : "dev");
const { getPrisma } = await import("../src/server/db.ts");
let prisma;

try {
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], handle.execOptions);
  await seedDemoDatabase(handle.databaseUrl);
  prisma = getPrisma();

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

  const resultPath = join(handle.directory, "article-action.json");
  const httpTestEnv = {
    ...handle.env,
    TEST_NEXT_COMMAND: nextCommand,
    TEST_OWNER_SESSION_TOKEN: ownerSessionToken,
    TEST_AUTH_SECRET: authSecret,
    TEST_ADMIN_EMAILS: "owner@example.test",
    TEST_ARTICLE_ACTION_RESULT: resultPath,
  };
  delete httpTestEnv.NODE_TEST_CONTEXT;

  execFileSync(process.execPath, ["--test", join(handle.root, "tests", "articles.http.integration.mjs")], {
    ...handle.execOptions,
    env: httpTestEnv,
    stdio: "inherit",
    timeout: 120_000,
  });

  const actionResult = JSON.parse(readFileSync(resultPath, "utf8"));
  const actionArticle = await prisma.article.findUnique({ where: { id: actionResult.articleId } });
  assert.equal(actionArticle?.slug, actionResult.slug);
  assert.equal(actionArticle?.status, "PUBLISHED", "Server Action 应完成撤下后的再次发布");
} finally {
  try {
    await prisma?.$disconnect();
  } finally {
    await handle.cleanup();
  }
}
