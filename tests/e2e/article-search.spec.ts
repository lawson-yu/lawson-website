import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createSessionAuth,
  startIsolatedApp,
  type IsolatedAppHandle,
} from "./fixtures/isolated-app";

const OWNER_EMAIL = "owner-search-42@example.test";
const AUTH_SECRET = "lawson-search-42-http-test-secret-32-bytes";
const OWNER_SESSION_TOKEN = `search-42-session-${randomUUID()}`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function articleTitleLink(page: Page, title: string) {
  return page
    .getByRole("region")
    .locator(".article-list-card__title", {
      hasText: new RegExp(`^${escapeRegExp(title)}$`),
    });
}

test.describe("站内中英文文章搜索与发布同步", () => {
  test.describe.configure({ mode: "serial" });

  let app: IsolatedAppHandle;
  let ownerAuth: Awaited<ReturnType<typeof createSessionAuth>>;

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    ownerAuth = await createSessionAuth(OWNER_SESSION_TOKEN, AUTH_SECRET);
    app = await startIsolatedApp({
      dirPrefix: "lawson-search-42-test-",
      projectPrefix: "lawson-test-42",
      mode: "dev",
      authSecret: AUTH_SECRET,
      adminEmails: OWNER_EMAIL,
      readyPath: "/zh/articles",
      seed: async ({ db }) => {
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
        await db.query(
          `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
           VALUES ($1, 'Search Test Owner', $2, true, NOW(), NOW())`,
          ["search-42-owner", OWNER_EMAIL],
        );
        await db.query(
          `INSERT INTO "session" ("id", "token", "expiresAt", "createdAt", "updatedAt", "userId")
           VALUES ($1, $2, $3, NOW(), NOW(), 'search-42-owner')`,
          ["search-42-owner-session", OWNER_SESSION_TOKEN, expiresAt],
        );

        await db.query(
          `INSERT INTO "Tag" ("id", "name") VALUES ('tag-ai', 'AI'), ('tag-db', 'Database')`,
        );

        // 历史已发布中文文章（searchText 刻意留空，验证检索可用且读取不回填）
        await db.query(
          `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "searchText", "status", "firstPublishedAt", "createdAt", "updatedAt")
           VALUES
             ('hist-zh-ai', 'hist-zh-ai', '历史语义检索笔记', '记录连续中文词组与代码命中规则。', 'zh', $1, '', 'PUBLISHED', '2026-11-20T00:00:00.000Z', NOW(), NOW()),
             ('en-db-article', 'en-db-article', 'PostgreSQL Caching Deep Dive', 'Case-insensitive search across English articles.', 'en', $2, '', 'PUBLISHED', '2026-11-19T00:00:00.000Z', NOW(), NOW()),
             ('draft-hidden', 'draft-hidden', '草稿 VECTOR_CODE_TOKEN', '草稿摘要', 'zh', '草稿正文', '草稿 VECTOR_CODE_TOKEN 草稿摘要 草稿正文', 'DRAFT', NULL, NOW(), NOW()),
             ('withdrawn-hidden', 'withdrawn-hidden', '已撤下 VECTOR_CODE_TOKEN', '撤下摘要', 'zh', '撤下正文', '已撤下 VECTOR_CODE_TOKEN 撤下摘要 撤下正文', 'WITHDRAWN', '2026-11-18T00:00:00.000Z', NOW(), NOW())`,
          [
            [
              "## 实现细节",
              "",
              "正文包含 **向量索引** 和 [权威指南](https://secret-url-only.example/hidden-slug)。",
              "",
              "```ts",
              "export const VECTOR_CODE_TOKEN = 'pg_ilike_ready';",
              "```",
            ].join("\n"),
            "Use `CACHE_COMPONENT_TOKEN` and read [Prisma Docs](https://prisma-hidden-target.example/docs).",
          ],
        );
        await db.query(
          `INSERT INTO "_ArticleToTag" ("A", "B") VALUES ('hist-zh-ai', 'tag-ai'), ('en-db-article', 'tag-db')`,
        );

        // 多篇同关键词文章，用于验证关键词+标签组合与手动继续加载
        for (let i = 1; i <= 7; i += 1) {
          const id = `batch-ai-${i}`;
          await db.query(
            `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "searchText", "status", "firstPublishedAt", "createdAt", "updatedAt")
             VALUES ($1, $1, $2, $3, 'zh', $4, '', 'PUBLISHED', $5, NOW(), NOW())`,
            [
              id,
              `批次检索样例 ${i}`,
              `用于验证组合筛选与加载更多 ${i}`,
              `共同关键词 BATCH_SEARCH_KEY 第 ${i} 篇。`,
              `2026-11-${String(10 + i).padStart(2, "0")}T00:00:00.000Z`,
            ],
          );
          await db.query(
            `INSERT INTO "_ArticleToTag" ("A", "B") VALUES ($1, 'tag-ai')`,
            [id],
          );
        }
      },
    });
  });

  test.afterAll(async () => {
    await app?.stop();
  });

  test("按关键词检索已发布历史数据：命中标题/摘要/正文/代码/链接文字，不命中 Markdown 标记与链接目标，不返回草稿与撤下文章", async ({
    page,
  }) => {
    // 标题/中文连续词组
    await page.goto(`${app.origin}/zh/articles?q=${encodeURIComponent("语义检索")}`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toBeVisible();
    await expect(page.getByText("PostgreSQL Caching Deep Dive")).toHaveCount(0);

    // 摘要
    await page.goto(`${app.origin}/zh/articles?q=${encodeURIComponent("连续中文词组")}`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toBeVisible();

    // 代码块（同时验证草稿与撤下文章不出现）
    await page.goto(`${app.origin}/zh/articles?q=vector_code_token`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toBeVisible();
    await expect(page.getByText("草稿 VECTOR_CODE_TOKEN")).toHaveCount(0);
    await expect(page.getByText("已撤下 VECTOR_CODE_TOKEN")).toHaveCount(0);

    // 链接可见文字
    await page.goto(`${app.origin}/zh/articles?q=${encodeURIComponent("权威指南")}`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toBeVisible();

    // 链接目标不参与匹配
    await page.goto(`${app.origin}/zh/articles?q=secret-url-only`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toHaveCount(0);
    await expect(
      page.getByRole("region").getByRole("status").getByRole("link", { name: "清除筛选" }),
    ).toBeVisible();

    // Markdown 标记不参与匹配
    await page.goto(`${app.origin}/zh/articles?q=${encodeURIComponent("## 实现细节")}`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toHaveCount(0);

    const { rows } = await app.db.query<{ searchText: string }>(
      `SELECT "searchText" FROM "Article" WHERE "id" = 'hist-zh-ai'`,
    );
    expect(rows[0]?.searchText, "查询不能在缓存读取时写回历史文章").toBe("");
  });

  test("英文忽略大小写与跨界面语言搜索：中英文界面均能搜到任一正文语言的已发布文章", async ({
    page,
  }) => {
    // 英文界面搜中文文章
    await page.goto(`${app.origin}/en/articles?q=${encodeURIComponent("向量索引")}`);
    await expect(articleTitleLink(page, "历史语义检索笔记")).toBeVisible();

    // 中文界面搜英文文章（忽略大小写 + 行内代码）
    await page.goto(`${app.origin}/zh/articles?q=cache_component_token`);
    await expect(articleTitleLink(page, "PostgreSQL Caching Deep Dive")).toBeVisible();

    await page.goto(`${app.origin}/zh/articles?q=postgresql+caching`);
    await expect(articleTitleLink(page, "PostgreSQL Caching Deep Dive")).toBeVisible();
  });

  test("关键词与标签组合、手动继续加载、标签切换回首批、详情标签清空关键词、失效标签保留关键词", async ({
    page,
    request,
  }) => {
    // 关键词 + 标签组合，首批 6 篇并带加载更多链接（保留 q 与 tag）
    const combinedResponse = await request.get(
      `${app.origin}/zh/articles?q=BATCH_SEARCH_KEY&tag=tag-ai`,
    );
    expect(combinedResponse.status()).toBe(200);
    const combinedHtml = await combinedResponse.text();
    expect(combinedHtml).toMatch(/批次检索样例 7/);
    expect(combinedHtml).toMatch(/批次检索样例 2/);
    expect(combinedHtml).not.toMatch(/批次检索样例 1</);
    expect(combinedHtml).toMatch(
      /href="\/zh\/articles\?q=BATCH_SEARCH_KEY&amp;tag=tag-ai&amp;limit=12"/,
    );

    // 在浏览器中校验搜索表单保留当前 tag 且不含 limit，确保提交关键词回到首批
    await page.goto(`${app.origin}/zh/articles?q=BATCH_SEARCH_KEY&tag=tag-ai`);
    const searchForm = page.getByRole("search");
    await expect(searchForm).toHaveAttribute("action", "/zh/articles");
    await expect(searchForm).toHaveAttribute("method", "get");
    await expect(searchForm.locator('input[type="hidden"][name="tag"]')).toHaveValue("tag-ai");
    await expect(searchForm.locator('input[name="limit"]')).toHaveCount(0);

    // 手动继续加载第 2 批
    await page.goto(`${app.origin}/zh/articles?q=BATCH_SEARCH_KEY&tag=tag-ai&limit=12`);
    await expect(articleTitleLink(page, "批次检索样例 1")).toBeVisible();
    // 标签选择器链接保留 q 且不带 limit（切换标签回到首批）
    const filterNav = page.getByRole("navigation", { name: "按标签筛选" });
    await expect(filterNav.getByRole("link", { name: "Database" })).toHaveAttribute(
      "href",
      "/zh/articles?q=BATCH_SEARCH_KEY&tag=tag-db",
    );
    await expect(filterNav.getByRole("link", { name: "全部文章" })).toHaveAttribute(
      "href",
      "/zh/articles?q=BATCH_SEARCH_KEY",
    );

    // 详情页标签跳转清空关键词
    await page.goto(`${app.origin}/zh/articles/hist-zh-ai`);
    await expect(page.getByLabel("文章标签").getByRole("link", { name: "AI" })).toHaveAttribute(
      "href",
      "/zh/articles?tag=tag-ai",
    );

    // 标签失效时保留关键词并提示，且回到首批（不包含最旧的样例 1）
    await page.goto(`${app.origin}/zh/articles?q=BATCH_SEARCH_KEY&tag=non-existent-tag&limit=12`);
    await expect(page.getByRole("region").getByText(/所选标签已失效/)).toBeVisible();
    await expect(articleTitleLink(page, "批次检索样例 7")).toBeVisible();
    await expect(articleTitleLink(page, "批次检索样例 1")).toHaveCount(0);

    // 组合无结果可清除筛选
    await page.goto(`${app.origin}/zh/articles?q=BATCH_SEARCH_KEY&tag=tag-db`);
    await expect(articleTitleLink(page, "批次检索样例 7")).toHaveCount(0);
    const clearInEmpty = page
      .getByRole("region")
      .locator(".articles-index__empty")
      .getByRole("link", { name: "清除筛选" });
    await expect(clearInEmpty).toBeVisible();
    await expect(clearInEmpty).toHaveAttribute("href", "/zh/articles");
  });

  test("发布、更新已发布文章同步维护搜索文本，撤下后立即退出搜索结果", async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([ownerAuth.playwrightCookie(app.origin)]);
    const page = await context.newPage();

    try {
      const slug = `live-search-${Date.now()}`;
      await page.goto(`${app.origin}/admin/articles/new`);

      await page.getByLabel("标题", { exact: true }).fill("实时搜索测试");
      await page.getByLabel("摘要", { exact: true }).fill("初始摘要");
      await page.getByRole("checkbox", { name: "AI" }).check();
      await page.getByLabel("正文语言").focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: "简体中文" }).click();
      await page.getByLabel("文章网址").fill(slug);
      await page
        .getByLabel("正文 Markdown")
        .fill(
          "初始正文包含 INITIAL_LIVE_TOKEN 与 [点击这里](https://never-match-live.example/x)。",
        );

      await page.getByRole("button", { name: "发布文章" }).click();
      const publishDialog = page.getByRole("alertdialog");
      await publishDialog.getByRole("button", { name: "发布文章" }).click();
      await page.waitForURL(/\/admin\/articles\/(?!new$)[^/]+$/);

      const editUrl = page.url();

      await page.goto(`${app.origin}/zh/articles?q=initial_live_token&tag=tag-ai`);
      await expect(articleTitleLink(page, "实时搜索测试")).toBeVisible();

      // 更新已发布文章
      await page.goto(editUrl);
      await page.getByLabel("摘要", { exact: true }).fill("更新后摘要");
      await page.getByLabel("正文 Markdown").fill("更新后正文包含 UPDATED_LIVE_TOKEN。");
      await page.getByRole("button", { name: "保存并立即公开" }).click();
      const saveDialog = page.getByRole("alertdialog");
      await saveDialog.getByRole("button", { name: "保存并立即公开" }).click();
      await expect(page.getByRole("status").getByText("文章已保存。")).toBeVisible();

      await page.goto(`${app.origin}/zh/articles?q=updated_live_token`);
      await expect(articleTitleLink(page, "实时搜索测试")).toBeVisible();
      await page.goto(`${app.origin}/zh/articles?q=initial_live_token`);
      await expect(articleTitleLink(page, "实时搜索测试")).toHaveCount(0);

      // 撤下文章后退出搜索结果
      await page.goto(editUrl);
      await page.getByRole("button", { name: "撤下文章" }).click();
      const withdrawDialog = page.getByRole("alertdialog");
      await withdrawDialog.getByRole("button", { name: "撤下文章" }).click();
      await expect(page.getByRole("button", { name: "重新发布" })).toBeVisible();

      await page.goto(`${app.origin}/zh/articles?q=updated_live_token`);
      await expect(articleTitleLink(page, "实时搜索测试")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
