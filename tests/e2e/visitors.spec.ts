import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import type { Client } from "pg";
import {
  createSessionAuth,
  createTestUser,
  startIsolatedApp,
  type IsolatedAppHandle,
} from "./fixtures/isolated-app";

const ownerEmail = "owner-50@example.test";
const authSecret = "lawson-issue-50-http-test-secret-32-bytes";

async function waitForDatabase(predicate: () => Promise<boolean>, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(150);
  }
  throw new Error("等待数据库状态更新超时");
}

async function countTableRows(
  db: Pick<Client, "query">,
  table: string,
  whereColumn?: string,
  value?: string,
): Promise<number> {
  const result = whereColumn
    ? await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM "${table}" WHERE "${whereColumn}" = $1`,
        [value],
      )
    : await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "${table}"`);
  return result.rows[0]?.count ?? 0;
}

test.describe("P0-3 访客账号鉴权隔离与访问记录主链路", () => {
  let app: IsolatedAppHandle | undefined;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startIsolatedApp({
      dirPrefix: "lawson-visitors-e2e-",
      projectPrefix: "lawson-visitors-e2e",
      authSecret,
      adminEmails: ownerEmail,
      readyPath: "/zh",
      seed: async ({ db }) => {
        const now = new Date();
        await db.query(
          `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "status", "firstPublishedAt", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, 'zh', $5, 'PUBLISHED', $6, $7, $7)`,
          [
            "v50-article",
            "v50-article",
            "访客记录测试文章",
            "用于验证已登录访客阅读记录。",
            "## 第一节\n\n测试正文。",
            new Date("2026-11-20T00:00:00Z"),
            now,
          ],
        );
        await db.query(
          `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "status", "firstPublishedAt", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, $6, 'zh', 'INTERNAL', 'PUBLISHED', $7, $8, $8)`,
          [
            "v50-project",
            "v50-project",
            "访客记录测试项目",
            "用于验证已登录访客项目访问记录。",
            "开发工具",
            "## 项目说明\n\n站内项目正文。",
            new Date("2026-11-20T00:00:00Z"),
            now,
          ],
        );
      },
    });
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await app?.stop();
  });

  test("未登录与普通访客拦截后台，匿名不计数，登录访客浏览落库且站长后台可见", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const { origin, db } = app!;
    const ownerToken = `owner-tok-${randomUUID()}`;
    const visitorToken = `visitor-tok-${randomUUID()}`;
    const ownerId = `owner-${randomUUID()}`;
    const visitorId = `visitor-${randomUUID()}`;

    await createTestUser(db, {
      id: ownerId,
      name: "Lawson Owner",
      email: ownerEmail,
      firstLoginAt: new Date("2026-11-01T00:00:00Z"),
      lastLoginAt: new Date("2026-11-25T00:00:00Z"),
      sessionToken: ownerToken,
    });
    await createTestUser(db, {
      id: visitorId,
      name: "Bob Visitor",
      email: "bob-visitor@example.test",
      firstLoginAt: new Date("2026-11-10T08:00:00Z"),
      lastLoginAt: new Date("2026-11-24T12:00:00Z"),
      sessionToken: visitorToken,
      googleAccountId: "google-bob",
    });

    const ownerAuth = createSessionAuth(ownerToken, authSecret);
    const visitorAuth = createSessionAuth(visitorToken, authSecret);

    // 1. 后台权限边界：未登录 307 重定向，普通访客 404 拦截
    expect((await fetch(`${origin}/admin`, { redirect: "manual" })).status).toBe(307);
    expect((await fetch(`${origin}/admin/visitors`, { redirect: "manual" })).status).toBe(307);
    expect(
      (
        await fetch(`${origin}/admin`, {
          headers: { cookie: visitorAuth.cookieHeader },
          redirect: "manual",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(`${origin}/admin/visitors`, {
          headers: { cookie: visitorAuth.cookieHeader },
          redirect: "manual",
        })
      ).status,
    ).toBe(404);

    // 2. 匿名浏览器访问不计入访问记录
    const anonContext = await browser.newContext();
    try {
      const anonPage = await anonContext.newPage();
      await anonPage.goto(`${origin}/zh/articles/v50-article`, { waitUntil: "networkidle" });
      await anonPage.goto(`${origin}/zh/projects/v50-project`, { waitUntil: "networkidle" });
    } finally {
      await anonContext.close();
    }
    expect(await countTableRows(db, "ArticleVisit")).toBe(0);
    expect(await countTableRows(db, "ProjectVisit")).toBe(0);

    // 3. 已登录访客浏览文章与站内项目详情落库且复访递增
    const visitorContext = await browser.newContext();
    try {
      await visitorContext.addCookies([visitorAuth.playwrightCookie(origin)]);
      const visitorPage = await visitorContext.newPage();
      await visitorPage.goto(`${origin}/zh/articles/v50-article`, { waitUntil: "networkidle" });
      await waitForDatabase(
        async () => (await countTableRows(db, "ArticleVisit", "visitorId", visitorId)) === 1,
      );
      await visitorPage.goto(`${origin}/zh/projects/v50-project`, { waitUntil: "networkidle" });
      await waitForDatabase(
        async () => (await countTableRows(db, "ProjectVisit", "visitorId", visitorId)) === 1,
      );
      await visitorPage.goto(`${origin}/zh/articles/v50-article`, { waitUntil: "networkidle" });
      await waitForDatabase(async () => {
        const visit = await db.query<{ visitCount: number }>(
          `SELECT "visitCount" FROM "ArticleVisit" WHERE "visitorId" = $1 AND "articleId" = $2`,
          [visitorId, "v50-article"],
        );
        return visit.rows[0]?.visitCount === 2;
      });
    } finally {
      await visitorContext.close();
    }

    // 4. 站长可在后台查看访客记录
    const ownerAdminRes = await fetch(`${origin}/admin/visitors`, {
      headers: { cookie: ownerAuth.cookieHeader },
    });
    expect(ownerAdminRes.status).toBe(200);
    const ownerAdminHtml = await ownerAdminRes.text();
    expect(ownerAdminHtml).toMatch(/bob-visitor@example\.test/);
    expect(ownerAdminHtml).toMatch(/访客记录测试文章/);
    expect(ownerAdminHtml).toMatch(/访客记录测试项目/);
    expect(ownerAdminHtml.replaceAll("<!-- -->", "")).toMatch(/2 次/);
  });
});
