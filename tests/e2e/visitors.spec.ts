import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "@playwright/test";
import type { Pool } from "pg";
import {
  createSignedSessionCookie,
  createTestUser,
  startIsolatedE2EServer,
  type IsolatedE2EServer,
} from "./isolated-server";

const ownerEmail = "owner-50@example.test";
const authSecret = "lawson-issue-50-http-test-secret-32-bytes";

function extractFormHiddenFields(html: string, predicate: (form: string) => boolean): Array<[string, string]> {
  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map(([match]) => match);
  const form = forms.find(predicate);
  expect(form, "未找到目标后台表单").toBeTruthy();
  const fields: Array<[string, string]> = [];
  for (const tag of form!.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)) {
    const name = tag[0].match(/name="([^"]+)"/)?.[1];
    const value = tag[0].match(/value="([^"]*)"/)?.[1] ?? "";
    if (name) {
      fields.push([name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&")]);
    }
  }
  expect(fields.length, "表单缺少隐藏字段").toBeGreaterThan(0);
  return fields;
}

async function submitForm(
  origin: string,
  path: string,
  hiddenFields: Array<[string, string]>,
  extraValues: Record<string, string>,
  cookieHeader?: string,
) {
  const body = new FormData();
  for (const [name, value] of hiddenFields) body.append(name, value);
  for (const [name, value] of Object.entries(extraValues)) body.set(name, value);
  return fetch(`${origin}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      origin,
      referer: `${origin}${path}`,
    },
    body,
  });
}

async function waitForDatabase(predicate: () => Promise<boolean>, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(150);
  }
  throw new Error("等待数据库状态更新超时");
}

async function countTableRows(db: Pool, table: string, whereColumn?: string, value?: string): Promise<number> {
  const result = whereColumn
    ? await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "${table}" WHERE "${whereColumn}" = $1`, [
        value,
      ])
    : await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "${table}"`);
  return result.rows[0]?.count ?? 0;
}

async function userExists(db: Pool, id: string): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM "user" WHERE "id" = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

test.describe("访客账号、隐私说明与访问记录 E2E", () => {
  test.describe.configure({ mode: "default" });

  let app: IsolatedE2EServer | undefined;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startIsolatedE2EServer({
      dirPrefix: "lawson-visitors-e2e-",
      projectPrefix: "lawson-visitors-e2e",
      env: {
        BETTER_AUTH_URL: "__ORIGIN__",
        BETTER_AUTH_SECRET: authSecret,
        GOOGLE_CLIENT_ID: "test-google-client-id",
        GOOGLE_CLIENT_SECRET: "test-google-client-secret",
        ADMIN_EMAILS: ownerEmail,
      },
      seed: async (db) => {
        const now = new Date();
        await db.query(
          `INSERT INTO "SiteSetting" ("id", "heroIntroduction", "contactUrl", "socialLinks", "updatedAt")
           VALUES (1, $1, $2, '[]'::jsonb, $3)
           ON CONFLICT ("id") DO UPDATE SET "contactUrl" = EXCLUDED."contactUrl", "updatedAt" = EXCLUDED."updatedAt"`,
          ["Lawson 测试介绍", "mailto:privacy@example.test", now],
        );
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

  test("中英文公开界面均可查阅隐私说明，明确记录范围、24 个月保留期与删除方式", async () => {
    const { origin } = app!;
    const zhRes = await fetch(`${origin}/zh/privacy`);
    expect(zhRes.status).toBe(200);
    const zhHtml = await zhRes.text();
    expect(zhHtml).toMatch(/隐私说明/);
    expect(zhHtml).toMatch(/24 个月/);
    expect(zhHtml).toMatch(/删除/);
    expect(zhHtml).toMatch(/邮箱/);
    expect(zhHtml).toMatch(/显示名/);
    expect(zhHtml).toMatch(/首次登录/);
    expect(zhHtml).toMatch(/最近登录/);
    expect(zhHtml).toMatch(/文章/);
    expect(zhHtml).toMatch(/项目/);
    expect(zhHtml).toMatch(/mailto:privacy@example\.test/);

    const enRes = await fetch(`${origin}/en/privacy`);
    expect(enRes.status).toBe(200);
    const enHtml = await enRes.text();
    expect(enHtml).toMatch(/Privacy/i);
    expect(enHtml).toMatch(/24 months/i);
    expect(enHtml).toMatch(/delet/i);
    expect(enHtml).toMatch(/mailto:privacy@example\.test/);

    // 页脚包含隐私说明入口
    const homeZh = await (await fetch(`${origin}/zh`)).text();
    expect(homeZh).toMatch(/href="\/zh\/privacy"/);
    const homeEn = await (await fetch(`${origin}/en`)).text();
    expect(homeEn).toMatch(/href="\/en\/privacy"/);
  });

  test("后台读取失败时侧栏可导航，恢复后可重试", async ({ browser }) => {
    test.setTimeout(90_000);
    const { origin, db } = app!;
    const ownerId = `failure-owner-${randomUUID()}`;
    const token = `failure-token-${randomUUID()}`;
    await createTestUser(db, {
      id: ownerId,
      name: "站长",
      email: ownerEmail,
      sessionToken: token,
    });

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const cookie = createSignedSessionCookie(token, authSecret, origin);
      await context.addCookies([{ name: cookie.name, value: cookie.value, url: origin }]);
      const page = await context.newPage();

      await db.query('ALTER TABLE "Tag" RENAME TO "Tag_unavailable"');
      await page.goto(`${origin}/admin/articles/tags`);
      await expect(page.getByText("标签读取失败，请重试。")).toBeVisible({ timeout: 30_000 });
      await page.getByRole("link", { name: "作品管理" }).click();
      await page.waitForURL("**/admin/projects");
      await page.goto(`${origin}/admin/articles/tags`);
      await expect(page.getByText("标签读取失败，请重试。")).toBeVisible({ timeout: 30_000 });

      await db.query('ALTER TABLE "Tag_unavailable" RENAME TO "Tag"');
      await page.getByRole("button", { name: "重试" }).click();
      await expect(page.getByText("标签读取失败，请重试。")).toBeHidden({ timeout: 30_000 });
      await expect(page.getByRole("link", { name: "作品管理" })).toBeVisible();
    } finally {
      await db.query('ALTER TABLE IF EXISTS "Tag_unavailable" RENAME TO "Tag"');
      await context.close();
      await db.query(`DELETE FROM "user" WHERE "id" = $1`, [ownerId]);
    }
  });

  test("访客列表按每页十位分页，刷新后保留页码", async ({ browser }) => {
    test.setTimeout(90_000);
    const { origin, db } = app!;
    const ownerId = `owner-pagination-${randomUUID()}`;
    const token = `pagination-${randomUUID()}`;
    await createTestUser(db, {
      id: ownerId,
      name: "站长",
      email: ownerEmail,
      sessionToken: token,
    });
    for (let index = 0; index < 11; index++) {
      await createTestUser(db, {
        id: `pagination-${index}`,
        name: `分页访客 ${index}`,
        email: `pagination-${index}@example.test`,
        lastLoginAt: new Date(Date.UTC(2025, 0, index + 1)),
      });
    }

    const context = await browser.newContext();
    try {
      const cookie = createSignedSessionCookie(token, authSecret, origin);
      await context.addCookies([{ name: cookie.name, value: cookie.value, url: origin }]);
      const page = await context.newPage();

      await page.goto(`${origin}/admin/visitors`, { waitUntil: "networkidle" });
      const rows = page.locator("table tbody tr");
      await expect(rows).toHaveCount(10);

      await page.getByRole("link", { name: "下一页" }).click();
      await page.waitForURL("**/admin/visitors?page=2");
      await expect(rows).toHaveCount(1);

      await page.reload({ waitUntil: "networkidle" });
      await expect(rows).toHaveCount(1);

      await page.goto(`${origin}/admin/visitors`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "删除访客 pagination-10@example.test" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "删除账号及记录" }).click();
      await expect(page.getByRole("status").filter({ hasText: "已删除该访客账号及全部关联记录" })).toBeVisible({
        timeout: 5_000,
      });
    } finally {
      await context.close();
      await db.query(`DELETE FROM "user" WHERE "id" = $1 OR "id" LIKE 'pagination-%'`, [ownerId]);
    }
  });

  test("匿名浏览与仅服务端获取不计入访问，已登录访客打开详情计数，站长可查看、清理并级联删除，非站长无法读写", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const { origin, db } = app!;
    const ownerToken = `owner-tok-${randomUUID()}`;
    const visitorToken = `visitor-tok-${randomUUID()}`;
    const ownerId = `owner-${randomUUID()}`;
    const visitorId = `visitor-${randomUUID()}`;
    const oldArticleId = "v50-old-article";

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

    const ownerCookie = createSignedSessionCookie(ownerToken, authSecret, origin);
    const visitorCookie = createSignedSessionCookie(visitorToken, authSecret, origin);

    try {
      // 1. 匿名浏览器访问详情不记录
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

      // 2. 已登录访客仅发起服务端 GET（模拟预取/RSC）不记录
      expect((await fetch(`${origin}/zh/articles/v50-article`, { headers: { cookie: visitorCookie.header } })).status).toBe(
        200,
      );
      expect((await fetch(`${origin}/zh/projects/v50-project`, { headers: { cookie: visitorCookie.header } })).status).toBe(
        200,
      );
      expect(await countTableRows(db, "ArticleVisit")).toBe(0);
      expect(await countTableRows(db, "ProjectVisit")).toBe(0);

      // 3. 已登录访客在浏览器实际打开文章和站内项目详情 -> 记录且复访递增
      const visitorContext = await browser.newContext();
      try {
        await visitorContext.addCookies([{ name: visitorCookie.name, value: visitorCookie.value, url: origin }]);
        const visitorPage = await visitorContext.newPage();
        await visitorPage.goto(`${origin}/zh/articles/v50-article`, { waitUntil: "networkidle" });
        await waitForDatabase(async () => (await countTableRows(db, "ArticleVisit", "visitorId", visitorId)) === 1);
        await visitorPage.goto(`${origin}/zh/projects/v50-project`, { waitUntil: "networkidle" });
        await waitForDatabase(async () => (await countTableRows(db, "ProjectVisit", "visitorId", visitorId)) === 1);

        // 再次打开文章详情，访问次数应增加到 2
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

      // 4. 权限边界：匿名重定向，非站长 404
      const anonAdmin = await fetch(`${origin}/admin/visitors`, { redirect: "manual" });
      expect(anonAdmin.status).toBe(307);
      const visitorAdmin = await fetch(`${origin}/admin/visitors`, {
        headers: { cookie: visitorCookie.header },
        redirect: "manual",
      });
      expect(visitorAdmin.status).toBe(404);

      // 5. 站长查看后台访客记录
      const ownerAdminRes = await fetch(`${origin}/admin/visitors`, {
        headers: { cookie: ownerCookie.header },
      });
      expect(ownerAdminRes.status).toBe(200);
      const ownerAdminHtml = await ownerAdminRes.text();
      expect(ownerAdminHtml).toMatch(/bob-visitor@example\.test/);
      expect(ownerAdminHtml).toMatch(/Bob Visitor/);
      expect(ownerAdminHtml).toMatch(/访客记录测试文章/);
      expect(ownerAdminHtml).toMatch(/访客记录测试项目/);
      expect(ownerAdminHtml).toMatch(/首次登录/);
      expect(ownerAdminHtml).toMatch(/最近登录/);
      expect(ownerAdminHtml).toMatch(/文章访问/);
      expect(ownerAdminHtml).toMatch(/项目访问/);
      expect(ownerAdminHtml.replaceAll("<!-- -->", "")).toMatch(/2 次/);

      const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      try {
        await ownerContext.addCookies([{ name: ownerCookie.name, value: ownerCookie.value, url: origin }]);
        const ownerPage = await ownerContext.newPage();
        await ownerPage.goto(`${origin}/admin/visitors`, { waitUntil: "networkidle" });
        const toggleNavigation = ownerPage.getByRole("button", { name: "切换侧栏" });
        await toggleNavigation.focus();
        await ownerPage.keyboard.press("Enter");
        await ownerPage.getByRole("link", { name: "文章管理" }).click();
        await ownerPage.waitForURL("**/admin/articles");

        await ownerPage.goto(`${origin}/admin/visitors`, { waitUntil: "networkidle" });
        await ownerPage.getByRole("button", { name: "删除访客 bob-visitor@example.test" }).click();
        const deleteDialog = ownerPage.getByRole("dialog");
        expect(await deleteDialog.textContent()).toMatch(/bob-visitor@example\.test/);
        await deleteDialog.getByRole("button", { name: "取消" }).click();
        expect(await userExists(db, visitorId)).toBe(true);

        await ownerPage.setViewportSize({ width: 390, height: 844 });
        await toggleNavigation.click();
        const mobileNavigation = ownerPage.getByRole("dialog");
        await expect(mobileNavigation).toBeVisible();
        const portalTheme = await mobileNavigation.evaluate(async (element) => ({
          background: getComputedStyle(document.body).getPropertyValue("--background").trim(),
          portalBackground: getComputedStyle(element).getPropertyValue("--background").trim(),
          radius: getComputedStyle(element).getPropertyValue("--radius").trim(),
          font: getComputedStyle(element).fontFamily,
          interLoaded: (await document.fonts.load('400 16px "Local Inter"', "Admin")).length > 0,
          colors: [
            getComputedStyle(element).backgroundColor,
            getComputedStyle(element).color,
            getComputedStyle(element).getPropertyValue("--primary").trim(),
          ].map((color) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const context = canvas.getContext("2d");
            if (!context) throw new Error("无法创建 2D 画布上下文");
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
          }),
        }));
        expect(portalTheme.portalBackground).toBe(portalTheme.background);
        expect(Math.max(...portalTheme.colors[0])).toBeLessThan(100);
        expect(Math.min(...portalTheme.colors[1])).toBeGreaterThan(140);
        expect(portalTheme.colors[2]).toEqual([229, 229, 229]);
        expect(portalTheme.radius).toMatch(/^0?\.625rem$/);
        expect(portalTheme.font).toMatch(/Local Inter/);
        expect(portalTheme.interLoaded).toBe(true);

        await mobileNavigation.getByRole("link", { name: "文章管理" }).click();
        await ownerPage.waitForURL("**/admin/articles");

        await ownerPage.goto(`${origin}/zh`, { waitUntil: "domcontentloaded" });
        const publicTheme = await ownerPage.locator("body").evaluate((element) => {
          const style = getComputedStyle(element);
          const context = document.createElement("canvas").getContext("2d");
          if (!context) throw new Error("无法创建 2D 画布上下文");
          const normalizeColor = (color: string) => {
            context.fillStyle = color;
            context.clearRect(0, 0, 1, 1);
            context.fillRect(0, 0, 1, 1);
            return Array.from(context.getImageData(0, 0, 1, 1).data);
          };
          return {
            background: normalizeColor(style.getPropertyValue("--background").trim()),
            expectedBackground: normalizeColor("oklch(0.145 0 0)"),
            primary: normalizeColor(style.getPropertyValue("--primary").trim()),
            expectedPrimary: normalizeColor("oklch(0.922 0 0)"),
            radius: style.getPropertyValue("--radius").trim(),
            font: style.fontFamily,
          };
        });
        expect(publicTheme.background).toEqual(publicTheme.expectedBackground);
        expect(publicTheme.primary).toEqual(publicTheme.expectedPrimary);
        expect(publicTheme.radius).toMatch(/^0?\.625rem$/);
        expect(publicTheme.font).not.toMatch(/Local Inter/);
      } finally {
        await ownerContext.close();
      }

      // 准备一条超过 24 个月的过期记录，验证清理表单与防越权
      const now = new Date();
      await db.query(
        `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "status", "firstPublishedAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, 'zh', $5, 'PUBLISHED', $6, $7, $7)`,
        [oldArticleId, oldArticleId, "过期测试文章", "摘要", "## 旧文", new Date("2023-01-01T00:00:00Z"), now],
      );
      await db.query(
        `INSERT INTO "ArticleVisit" ("id", "visitorId", "articleId", "firstVisitedAt", "lastVisitedAt", "visitCount")
         VALUES ($1, $2, $3, $4, $5, 1)`,
        [
          randomUUID(),
          visitorId,
          oldArticleId,
          new Date("2023-05-01T00:00:00Z"),
          new Date("2023-05-02T00:00:00Z"),
        ],
      );

      const pruneForm = extractFormHiddenFields(ownerAdminHtml, (form) =>
        form.includes('data-action="prune-visitor-records"'),
      );
      const deleteForm = extractFormHiddenFields(
        ownerAdminHtml,
        (form) => form.includes('data-action="delete-visitor"') && form.includes(`value="${visitorId}"`),
      );

      // 非站长与匿名不能执行清理或删除
      for (const unauthorizedCookie of [undefined, visitorCookie.header]) {
        const pruneAttempt = await submitForm(origin, "/admin/visitors", pruneForm, {}, unauthorizedCookie);
        expect(pruneAttempt.status).not.toBe(200);
        const deleteAttempt = await submitForm(
          origin,
          "/admin/visitors",
          deleteForm,
          { visitorId },
          unauthorizedCookie,
        );
        expect(deleteAttempt.status).not.toBe(200);
      }
      expect(await countTableRows(db, "ArticleVisit", "visitorId", visitorId)).toBe(2);
      expect(await userExists(db, visitorId)).toBe(true);

      // 6. 站长执行 24 个月清理
      const pruneOk = await submitForm(origin, "/admin/visitors", pruneForm, {}, ownerCookie.header);
      expect(pruneOk.status).toBe(200);
      expect(await countTableRows(db, "ArticleVisit", "visitorId", visitorId)).toBe(1);

      // 7. 站长删除测试访客账号 -> 级联删除会话、账号与访问记录
      const deleteOk = await submitForm(origin, "/admin/visitors", deleteForm, { visitorId }, ownerCookie.header);
      expect(deleteOk.status).toBe(200);
      expect(await userExists(db, visitorId)).toBe(false);
      expect(await countTableRows(db, "session", "userId", visitorId)).toBe(0);
      expect(await countTableRows(db, "account", "userId", visitorId)).toBe(0);
      expect(await countTableRows(db, "ArticleVisit", "visitorId", visitorId)).toBe(0);
      expect(await countTableRows(db, "ProjectVisit", "visitorId", visitorId)).toBe(0);

      // 被删访客的会话立即失效
      const deletedSessionRes = await fetch(`${origin}/api/auth/get-session`, {
        headers: { cookie: visitorCookie.header },
      });
      expect(await deletedSessionRes.json()).toBeNull();
    } finally {
      await db.query(`DELETE FROM "Article" WHERE "id" = $1`, [oldArticleId]);
      await db.query(`DELETE FROM "user" WHERE "id" IN ($1, $2)`, [ownerId, visitorId]);
    }
  });
});
