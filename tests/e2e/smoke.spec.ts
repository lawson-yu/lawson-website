import { expect, test } from "@playwright/test";
import { startIsolatedApp, type IsolatedAppHandle } from "./fixtures/isolated-app";

test.describe("P0-1 公开站核心可达与双语冒烟", () => {
  let app: IsolatedAppHandle | undefined;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startIsolatedApp({
      dirPrefix: "lawson-smoke-e2e-",
      projectPrefix: "lawson-smoke-e2e",
      readyPath: "/api/health",
      seed: async ({ db }) => {
        const now = new Date();
        await db.query(
          `INSERT INTO "SiteSetting" ("id", "heroIntroduction", "heroIntroductionEn", "contactUrl", "socialLinks", "updatedAt")
           VALUES (1, $1, $2, $3, '[]'::jsonb, $4)
           ON CONFLICT ("id") DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt"`,
          ["Lawson 冒烟测试中文介绍", "Lawson smoke test intro", "mailto:smoke@example.test", now],
        );
        await db.query(
          `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "status", "firstPublishedAt", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, 'zh', $5, 'PUBLISHED', $6, $7, $7)`,
          [
            "smoke-article",
            "smoke-article",
            "冒烟验收文章",
            "验证公开站文章列表与详情可达。",
            "## 正文\n\n冒烟验收内容。",
            new Date("2026-11-20T00:00:00Z"),
            now,
          ],
        );
        await db.query(
          `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "status", "firstPublishedAt", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, $6, 'zh', 'INTERNAL', 'PUBLISHED', $7, $8, $8)`,
          [
            "smoke-project",
            "smoke-project",
            "冒烟验收作品",
            "验证公开站作品列表与详情可达。",
            "工具",
            "## 作品详情\n\n冒烟验收作品正文。",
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

  test("健康检查、根路径重定向、首页/文章/作品页可达及中英文界面切换正常", async ({ page }) => {
    test.setTimeout(60_000);
    const { origin } = app!;

    const health = await fetch(`${origin}/api/health`);
    expect(health.status).toBe(200);

    const rootRedirect = await fetch(`${origin}/`, { redirect: "manual" });
    expect(rootRedirect.status).toBe(301);
    expect(rootRedirect.headers.get("location")).toMatch(/\/zh$/);

    await page.goto(`${origin}/zh`);
    await expect(page.locator("main")).toBeVisible();

    await page.goto(`${origin}/zh/articles`);
    await expect(page.getByRole("link", { name: /冒烟验收文章/ }).first()).toBeVisible();
    await page.getByRole("link", { name: /冒烟验收文章/ }).first().click();
    await expect(page).toHaveURL(/\/zh\/articles\/smoke-article(\?|$)/);
    await expect(page.getByRole("heading", { name: "冒烟验收文章", exact: true })).toBeVisible();

    await page.goto(`${origin}/zh/projects`);
    await expect(page.getByRole("link", { name: /冒烟验收作品/ }).first()).toBeVisible();
    await page.getByRole("link", { name: /冒烟验收作品/ }).first().click();
    await expect(page).toHaveURL(/\/zh\/projects\/smoke-project(\?|$)/);
    await expect(page.getByRole("heading", { name: "冒烟验收作品", exact: true })).toBeVisible();

    await page.goto(`${origin}/zh/articles`);
    await expect(page.getByRole("link", { name: /冒烟验收文章/ }).first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("header.public-chrome").getByRole("button", { name: "EN", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/articles$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    await page.goto(`${origin}/en/projects`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("link", { name: /冒烟验收作品/ }).first()).toBeVisible();
  });
});
