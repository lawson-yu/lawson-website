import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startArticlesAppHarness, type ArticlesAppHarness } from "./fixtures/articles-app";

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? decodeHtml(match[1]) : null;
}

function formHiddenFields(html: string, className: string): [string, string][] {
  const form = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)]
    .map(([markup]) => markup)
    .find((markup) => markup.includes(`class="${className}"`));
  expect(form, `页面中应包含 ${className} 表单`).toBeTruthy();

  const fields: [string, string][] = [];
  for (const [input] of form!.matchAll(/<input\b[^>]*>/g)) {
    const name = attribute(input, "name");
    const type = attribute(input, "type");
    if (type !== "hidden" || !name) continue;
    fields.push([name, attribute(input, "value") ?? ""]);
  }
  return fields;
}

function redirectPath(response: Response, origin: string): string | null {
  const location = response.headers.get("location");
  if (location) return new URL(location, origin).pathname;
  const actionRedirect = response.headers.get("x-action-redirect");
  if (actionRedirect) return actionRedirect.split(";", 1)[0];
  return null;
}

async function submitProjectAction(
  app: ArticlesAppHarness,
  path: string,
  hiddenFields: [string, string][],
  values: Record<string, string>,
): Promise<Response> {
  const formData = new FormData();
  for (const [name, value] of hiddenFields) formData.set(name, value);
  for (const [name, value] of Object.entries(values)) formData.set(name, value);
  return fetch(`${app.origin}${path}`, {
    method: "POST",
    headers: { cookie: app.ownerCookieHeader, origin: app.origin, referer: `${app.origin}${path}` },
    body: formData,
    redirect: "manual",
  });
}

async function submitArticleForm(
  app: ArticlesAppHarness,
  path: string,
  html: string,
  intent: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  const form = html.match(/<form\b[^>]*class="article-editor"[^>]*>[\s\S]*?<\/form>/);
  expect(form, "文章编辑页应包含编辑表单").toBeTruthy();

  const formData = new FormData();
  for (const input of form![0].matchAll(/<input\b[^>]*>/g)) {
    const tag = input[0];
    const name = attribute(tag, "name");
    const value = attribute(tag, "value");
    if (name && attribute(tag, "type") === "hidden") formData.append(name, value ?? "");
    else if (name) formData.set(name, value ?? "");
  }
  for (const textarea of form![0].matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = attribute(`<textarea ${textarea[1]}>`, "name");
    if (name) formData.set(name, decodeHtml(textarea[2]));
  }
  for (const select of form![0].matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const name = attribute(`<select ${select[1]}>`, "name");
    const selected = [...select[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)].find((option) =>
      /\bselected(?:="")?/.test(option[1]),
    );
    if (name && selected) {
      formData.set(name, attribute(`<option ${selected[1]}>`, "value") ?? decodeHtml(selected[2]));
    }
  }
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  formData.set("intent", intent);

  return fetch(`${app.origin}${path}`, {
    method: "POST",
    headers: { cookie: app.ownerCookieHeader, origin: app.origin },
    body: formData,
    redirect: "manual",
  });
}

test.describe("文章发布、后台管理与公开可见性 E2E", () => {
  test.describe.configure({ mode: "serial", timeout: 90_000 });

  let app: ArticlesAppHarness;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startArticlesAppHarness();
  });

  test.afterAll(async () => {
    await app?.stop();
  });

  test("双语文章与作品列表、详情只公开已发布内容，草稿、撤下和无效地址返回真实 404", async () => {
    for (const locale of ["zh", "en"] as const) {
      const listResponse = await fetch(`${app.origin}/${locale}/articles`);
      const list = await listResponse.text();

      expect(listResponse.status).toBe(200);
      expect(list).toMatch(locale === "zh" ? /最新文章/ : /Latest articles/);
      expect(list, `公开文章列表缺少发布内容。Next 日志：\n${app.getServerOutput().slice(-4_000)}`).toMatch(
        /已发布的文章/,
      );
      const publishedLink = [...list.matchAll(/href="([^"]+)"/g)]
        .map((match) => match[1])
        .find((href) => new URL(href, app.origin).pathname === `/${locale}/articles/published-article`);
      expect(publishedLink, `${locale} 列表应链接到发布文章`).toBeTruthy();
      const returnTo = new URL(publishedLink!, app.origin).searchParams.get("returnTo");
      expect(returnTo, "文章卡片应保留原列表地址").toBeTruthy();
      expect(new URL(returnTo!, app.origin).pathname).toBe("/articles");
      expect(list).not.toMatch(/未发布的文章|已撤下的文章/);

      const detailResponse = await fetch(`${app.origin}/${locale}/articles/published-article`);
      const detail = await detailResponse.text();

      expect(detailResponse.status).toBe(200);
      expect(detail).toMatch(/已发布的文章/);
      expect(detail).toMatch(/Lawson/);
      expect(detail).toMatch(/主要内容/);
      expect(detail).toMatch(/<h2 id="主要内容" tabindex="-1">/);
      expect(detail).toMatch(/href="#setext-heading">Setext Heading<\/a>/);
      expect(detail).toMatch(/<h2 id="setext-heading" tabindex="-1">Setext Heading<\/h2>/);
      expect(detail).toMatch(/article-reading__tags/);
      expect(detail).toMatch(/AI/);
      expect(detail).toMatch(/content-reading__cover/);
      expect(detail).toMatch(/<time dateTime=/i);
      expect(detail).toMatch(/文章摘要/);
      expect(detail).toMatch(new RegExp(`<html[^>]*lang="${locale}"`));
      expect(detail).toMatch(/<article[^>]*lang="zh"/);

      const projectsResponse = await fetch(`${app.origin}/${locale}/projects`);
      const projects = await projectsResponse.text();
      expect(projectsResponse.status).toBe(200);
      expect(projects).toMatch(/已发布作品/);
      expect(projects).toMatch(new RegExp(`href="/${locale}/projects/published-internal-project"`));
      expect(projects).not.toMatch(/未发布内链作品|已撤下内链作品/);

      const projectResponse = await fetch(`${app.origin}/${locale}/projects/published-internal-project`);
      const project = await projectResponse.text();
      expect(projectResponse.status).toBe(200);
      expect(project).toMatch(/<h1[^>]*>已发布作品<\/h1>/);
      expect(project).toMatch(/<h2[^>]*>项目正文/);
      expect(project).toMatch(/跨语言界面下的项目内容。/);
      expect(project).toMatch(new RegExp(`<html[^>]*lang="${locale}"`));
      expect(project).toMatch(/<article[^>]*lang="zh"/);
    }

    for (const locale of ["zh", "en"] as const) {
      for (const slug of ["missing-article", "draft-article", "withdrawn-article"]) {
        const response = await fetch(`${app.origin}/${locale}/articles/${slug}`);
        await response.text();
        expect(response.status, `${locale}/${slug} 必须返回 HTTP 404`).toBe(404);
      }
      for (const slug of ["missing-project", "legacy-internal", "withdrawn-internal-project", "personal-website"]) {
        const response = await fetch(`${app.origin}/${locale}/projects/${slug}`);
        expect(response.status, `${locale}/${slug} 必须返回 HTTP 404`).toBe(404);
      }
    }
  });

  test("站长可从列表取消和确认永久删除草稿", async ({ browser }) => {
    await app.withDatabase(async (database) => {
      await database.query(
        `INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ('issue75-draft', '待删除的文章', 'DRAFT', NOW())`,
      );
      const context = await app.createAuthenticatedContext(browser);
      try {
        const page = await context.newPage();
        await page.goto(`${app.origin}/admin/articles?status=DRAFT`);
        const row = page.getByRole("row", { name: /待删除的文章/ });
        await row.getByRole("button", { name: "操作" }).click();
        await page.getByRole("menuitem", { name: "永久删除" }).click();
        const dialog = page.getByRole("alertdialog");
        await expect(dialog.getByText(/待删除的文章/)).toBeVisible();
        await expect(dialog.getByText(/访问记录.*清除/)).toBeVisible();
        await expect(dialog.getByText(/404/)).toBeVisible();
        await dialog.getByRole("button", { name: "取消" }).click();
        await expect(row).toHaveCount(1);
        await row.getByRole("button", { name: "操作" }).click();
        await page.getByRole("menuitem", { name: "永久删除" }).click();
        await dialog.getByRole("button", { name: "确认删除" }).click();
        await expect(row).toBeHidden();
      } finally {
        await context.close();
        await database.query(`DELETE FROM "Article" WHERE "id" = 'issue75-draft'`);
      }
    });
  });

  test("文章和作品可从列表移出首页、撤下并删除访问记录", async ({ browser }) => {
    await app.withDatabase(async (database) => {
      await database.query(
        `INSERT INTO "user" ("id", "name", "email", "updatedAt") VALUES ('issue75-visitor', '测试访客', 'issue75@example.test', NOW())`,
      );
      await database.query(
        `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "body", "bodyLanguage", "status", "featuredRank", "firstPublishedAt", "updatedAt")
         VALUES ('issue75-article', 'issue75-article', '操作测试文章', '摘要', '正文', 'zh', 'PUBLISHED', 99, NOW(), NOW())`,
      );
      await database.query(
        `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "status", "featuredRank", "firstPublishedAt", "updatedAt")
         VALUES ('issue75-project', 'issue75-project', '操作测试作品', '摘要', '应用', '正文', 'zh', 'PUBLISHED', 99, NOW(), NOW())`,
      );
      await database.query(
        `INSERT INTO "session" ("id", "token", "userId", "expiresAt", "updatedAt")
         VALUES ('issue75-session', 'issue75-token', 'issue75-visitor', NOW() + INTERVAL '1 hour', NOW())`,
      );

      const context = await app.createAuthenticatedContext(browser);
      const visitorCookie = await app.signSessionCookie("issue75-token");
      const visitor = await app.createAuthenticatedContext(browser, visitorCookie);

      try {
        const page = await context.newPage();
        const visitorPage = await visitor.newPage();

        for (const kind of ["articles", "projects"] as const) {
          const response = await visitorPage.goto(`${app.origin}/admin/${kind}`);
          expect(response?.status(), "非站长不能访问后台列表").not.toBe(200);
        }

        const targets = [
          ["articles", "操作测试文章", "issue75-article", "Article", "ArticleVisit", "articleId"],
          ["projects", "操作测试作品", "issue75-project", "Project", "ProjectVisit", "projectId"],
        ] as const;

        for (const [kind, title, id, model, visits, visitColumn] of targets) {
          await visitorPage.goto(`${app.origin}/zh/${kind}/${id}`);
          await expect(visitorPage.getByText(title, { exact: true }).first()).toBeVisible();

          await expect
            .poll(async () => {
              const recorded = await database.query<{ count: number }>(
                `SELECT count(*)::int AS count FROM "${visits}" WHERE "${visitColumn}" = $1 AND "visitorId" = 'issue75-visitor'`,
                [id],
              );
              return recorded.rows[0]?.count ?? 0;
            }, { message: "登录访客打开详情应产生访问记录" })
            .toBe(1);

          await page.goto(`${app.origin}/admin/visitors`);
          await expect(page.getByText(title, { exact: true }).first()).toBeVisible();

          await page.goto(`${app.origin}/admin/${kind}?status=PUBLISHED`);
          let row = page.getByRole("row", { name: new RegExp(title) });
          await row.getByRole("button", { name: "操作" }).click();
          await expect(page.getByRole("menuitem", { name: "永久删除" })).toHaveCount(0);
          await page.getByRole("menuitem", { name: "移出首页" }).click();
          await expect(row.getByText("首页精选 · 第 99 位")).toBeHidden();
          expect((await fetch(`${app.origin}/zh/${kind}/${id}`)).status).toBe(200);

          const removed = await database.query<{ status: string; featuredRank: number | null }>(
            `SELECT "status", "featuredRank" FROM "${model}" WHERE "id" = $1`,
            [id],
          );
          expect(removed.rows[0]?.status).toBe("PUBLISHED");
          expect(removed.rows[0]?.featuredRank).toBeNull();

          const ranks = await database.query<{ featuredRank: number }>(
            `SELECT "featuredRank" FROM "${model}" WHERE "status" IN ('PUBLISHED', 'WITHDRAWN') AND "featuredRank" IS NOT NULL ORDER BY "featuredRank", "id"`,
          );
          expect(
            ranks.rows.map((item) => item.featuredRank),
            "移出首页后剩余排序应连续",
          ).toEqual(ranks.rows.map((_, index) => index + 1));

          await row.getByRole("button", { name: "操作" }).click();
          await page.getByRole("menuitem", { name: "撤下", exact: true }).click();
          await expect(row).toBeHidden();
          expect((await fetch(`${app.origin}/zh/${kind}/${id}`)).status).toBe(404);

          await page.goto(`${app.origin}/admin/visitors`);
          await expect(page.getByText(title, { exact: true }).first()).toBeVisible();

          await page.goto(`${app.origin}/admin/${kind}?status=WITHDRAWN`);
          row = page.getByRole("row", { name: new RegExp(title) });
          await row.getByRole("button", { name: "操作" }).click();
          await page.getByRole("menuitem", { name: "永久删除" }).click();
          await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
          await expect(page.getByRole("alertdialog")).toBeHidden();
          await expect(row).toBeHidden();

          const remaining = await database.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM "${visits}" WHERE "${visitColumn}" = $1`,
            [id],
          );
          expect(remaining.rows[0]?.count).toBe(0);
          expect((await fetch(`${app.origin}/zh/${kind}/${id}`)).status).toBe(404);

          await page.goto(`${app.origin}/admin/visitors`);
          await expect(page.locator("#visitor-issue75-visitor").getByText("issue75@example.test")).toBeVisible();
          await expect(page.getByText(title, { exact: true }), "删除后访客记录页面不能显示已删除内容").toHaveCount(0);
        }
      } finally {
        await visitor.close();
        await context.close();
        await database.query(`DELETE FROM "Article" WHERE "id" = 'issue75-article'`);
        await database.query(`DELETE FROM "Project" WHERE "id" = 'issue75-project'`);
        await database.query(`DELETE FROM "user" WHERE "id" = 'issue75-visitor'`);
      }
    });
  });

  test("删除末页最后一条后返回上一页并保留筛选", async ({ browser }) => {
    await app.withDatabase(async (database) => {
      try {
        for (const [kind, model] of [
          ["articles", "Article"],
          ["projects", "Project"],
        ] as const) {
          const count = Number(
            (await database.query<{ count: string }>(`SELECT count(*) FROM "${model}" WHERE "status" = 'DRAFT'`)).rows[0]
              .count,
          );
          const extra = (((11 - count) % 10) + 10) % 10 || 10;
          for (let i = 0; i < extra; i++) {
            if (kind === "articles") {
              await database.query(
                `INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, 'DRAFT', $3)`,
                [`issue75-last-${i}`, `末页文章${i}`, new Date(2000, 0, i + 1)],
              );
            } else {
              await database.query(
                `INSERT INTO "Project" ("id", "slug", "name", "description", "status", "updatedAt") VALUES ($1, $1, $2, '摘要', 'DRAFT', $3)`,
                [`issue75-last-${i}`, `末页作品${i}`, new Date(2000, 0, i + 1)],
              );
            }
          }
          const lastPage = Math.ceil((count + extra) / 10);
          const context = await app.createAuthenticatedContext(browser);
          try {
            const page = await context.newPage();
            await page.goto(`${app.origin}/admin/${kind}?status=DRAFT&page=${lastPage}`);
            const row = page.getByRole("row", { name: new RegExp(kind === "articles" ? "末页文章0" : "末页作品0") });
            await row.getByRole("button", { name: "操作" }).click();
            await page.getByRole("menuitem", { name: "永久删除" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
            await page.waitForURL(
              (url) => url.searchParams.get("page") === (lastPage - 1 > 1 ? String(lastPage - 1) : null),
            );
            expect(new URL(page.url()).searchParams.get("status")).toBe("DRAFT");
          } finally {
            await context.close();
            await database.query(`DELETE FROM "${model}" WHERE "id" LIKE 'issue75-last-%'`);
          }
        }
      } finally {
        await database.query(`DELETE FROM "Article" WHERE "id" LIKE 'issue75-last-%'`);
        await database.query(`DELETE FROM "Project" WHERE "id" LIKE 'issue75-last-%'`);
      }
    });
  });

  test("站长列表按条件筛选后分页并保留地址", async ({ browser }) => {
    await app.withDatabase(async (database) => {
      try {
        for (let i = 0; i < 12; i++) {
          await database.query(
            `INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, 'DRAFT', $3)`,
            [`issue74-a-${i}`, `分页文章${i}`, new Date(2030, 0, i + 1)],
          );
          await database.query(
            `INSERT INTO "Project" ("id", "slug", "name", "description", "status", "updatedAt") VALUES ($1, $1, $2, $3, 'DRAFT', $4)`,
            [`issue74-p-${i}`, `分页作品${i}`, "测试", new Date(2030, 0, i + 1)],
          );
        }

        for (const [kind, label] of [
          ["articles", "分页文章"],
          ["projects", "分页作品"],
        ] as const) {
          const headers = { cookie: app.ownerCookieHeader };
          const first = await (await fetch(`${app.origin}/admin/${kind}?status=DRAFT&selection=UNFEATURED`, { headers })).text();
          const second = await (
            await fetch(`${app.origin}/admin/${kind}?status=DRAFT&selection=UNFEATURED&page=2`, { headers })
          ).text();
          expect(first).toMatch(new RegExp(`${label}11`));
          expect(first).not.toMatch(new RegExp(`${label}0`));
          expect(second).toMatch(new RegExp(`${label}0`));
          expect(second).not.toMatch(new RegExp(`${label}11`));
        }

        const context = await app.createAuthenticatedContext(browser);
        try {
          const page = await context.newPage();
          for (const kind of ["articles", "projects"] as const) {
            await page.goto(`${app.origin}/admin/${kind}`);
            await page.locator("#admin-content-status").click();
            await page.getByRole("option", { name: "草稿" }).click();
            await page.waitForURL(/status=DRAFT/);
            await page.locator("#admin-content-featured").click();
            await page.getByRole("option", { name: "未设为首页精选" }).click();
            await page.waitForURL(/selection=UNFEATURED/);
            await page.getByRole("button", { name: "下一页" }).click();
            await page.waitForURL(/page=2/);
            await page.reload();
            await expect(page.locator("#admin-content-status")).toHaveText(/草稿/);
            await expect(page.locator("#admin-content-featured")).toHaveText(/未设为首页精选/);
            await page.goBack();
            await page.waitForURL((url) => !url.searchParams.has("page"));
            await expect(page.locator("#admin-content-status")).toHaveText(/草稿/);
          }
        } finally {
          await context.close();
        }
      } finally {
        await database.query(`DELETE FROM "Article" WHERE "id" LIKE 'issue74-a-%'`);
        await database.query(`DELETE FROM "Project" WHERE "id" LIKE 'issue74-p-%'`);
      }
    });
  });

  test("标签列表按 URL 分页，每页最多显示十条", async () => {
    await app.withDatabase(async (database) => {
      try {
        for (let index = 0; index < 12; index++) {
          await database.query(`INSERT INTO "Tag" ("id", "name") VALUES ($1, $2)`, [
            `issue76-${index}`,
            `标签分页${String(index).padStart(2, "0")}`,
          ]);
        }
        const headers = { cookie: app.ownerCookieHeader };
        const first = await fetch(`${app.origin}/admin/articles/tags?page=1`, { headers });
        const firstBody = await first.text();
        const second = await fetch(`${app.origin}/admin/articles/tags?page=2`, { headers });
        const secondBody = await second.text();
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(firstBody).toMatch(/标签分页00/);
        expect(firstBody).not.toMatch(/标签分页11/);
        expect(secondBody).toMatch(/标签分页11/);
        expect(secondBody).not.toMatch(/标签分页00/);
      } finally {
        await database.query(`DELETE FROM "Tag" WHERE "id" LIKE $1`, ["issue76-%"]);
      }
    });
  });

  test("站长通过标签页面新增、改名和移除", async ({ browser }) => {
    const context = await app.createAuthenticatedContext(browser);
    const page = await context.newPage();
    try {
      await page.goto(`${app.origin}/admin/articles/tags`);
      await page.getByRole("button", { name: "新增标签" }).click();
      let dialog = page.getByRole("dialog");
      await dialog.getByLabel("标签名称").fill("工单76测试标签");
      await dialog.getByRole("button", { name: "新增标签" }).click();
      await expect(page.getByText("标签已新增。")).toBeVisible();

      const row = page.getByRole("row", { name: /工单76测试标签/ });
      await row.getByRole("button", { name: "改名" }).click();
      dialog = page.getByRole("dialog");
      await dialog.getByLabel("标签名称").fill("工单76已改名");
      await dialog.getByRole("button", { name: "保存名称" }).click();
      await expect(page.getByText("标签名称已更新。")).toBeVisible();

      await page.getByRole("row", { name: /工单76已改名/ }).getByRole("button", { name: "移除标签" }).click();
      dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "移除标签" }).click();
      await expect(page.getByText("标签已移除，关联文章仍保持公开。")).toBeVisible();
      await expect(page.getByRole("row", { name: /工单76已改名/ })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("PostgreSQL 并发首次发布与作品草稿保存保持首次地址一致", async () => {
    await app.withDatabase(async (database) => {
      const suffix = randomUUID();
      const articleId = `race-article-${suffix}`;
      const projectId = `race-project-${suffix}`;
      const initialProjectSlug = `race-project-initial-${suffix}`;
      const savedProjectSlug = `race-project-saved-${suffix}`;
      const articleCases = [`race-article-a-${suffix}`, `race-article-b-${suffix}`].map((slug, index) => ({
        slug,
        title: `并发文章版本 ${index + 1}`,
        body: `## 并发版本 ${index + 1}`,
      }));
      let triggerInstalled = false;

      try {
        await database.query(
          `INSERT INTO "Article" ("id", "title", "updatedAt") VALUES ($1, '并发草稿', NOW())`,
          [articleId],
        );
        await database.query(
          `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "cardTarget", "body", "contentLanguage", "status", "updatedAt")
           VALUES ($1, $2, '草稿原名', '用于验证草稿保存和首次发布交错。', '实验项目', 'INTERNAL', '## 原始正文', 'zh', 'DRAFT', NOW())`,
          [projectId, initialProjectSlug],
        );
        await database.query(`
          CREATE FUNCTION "test_pause_content_race"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            PERFORM pg_sleep(0.3);
            RETURN NEW;
          END
          $$;
          CREATE TRIGGER "test_pause_article_race" BEFORE UPDATE ON "Article"
            FOR EACH ROW EXECUTE FUNCTION "test_pause_content_race"();
          CREATE TRIGGER "test_pause_project_race" BEFORE UPDATE ON "Project"
            FOR EACH ROW EXECUTE FUNCTION "test_pause_content_race"();
        `);
        triggerInstalled = true;

        const headers = { cookie: app.ownerCookieHeader };
        const articlePath = `/admin/articles/${articleId}`;
        const articleEditorResponse = await fetch(`${app.origin}${articlePath}`, { headers });
        expect(articleEditorResponse.status).toBe(200);
        const articleEditor = await articleEditorResponse.text();

        const articleResponses = await Promise.all(
          articleCases.map(({ slug, title, body }) =>
            submitArticleForm(app, articlePath, articleEditor, "publish", {
              title,
              excerpt: `用于 ${slug} 的摘要。`,
              bodyLanguage: "zh",
              body,
              slug,
            }),
          ),
        );
        const articleBodies = await Promise.all(articleResponses.map((response) => response.text()));
        expect(articleResponses.every((response) => response.status === 200), articleBodies.join("\n")).toBe(true);

        const publishedArticle = await database.query<{
          slug: string;
          status: string;
          firstPublishedAt: Date | null;
          title: string;
          body: string;
        }>(`SELECT "slug", "status", "firstPublishedAt", "title", "body" FROM "Article" WHERE "id" = $1`, [articleId]);
        const article = publishedArticle.rows[0];
        expect(article.status, articleBodies.join("\n")).toBe("PUBLISHED");
        expect(article.firstPublishedAt, "并发首次发布应写入首次发布时间").toBeInstanceOf(Date);
        const articleWinner = articleCases.find(({ slug }) => slug === article.slug);
        expect(articleWinner, `最终地址必须来自一次完整发布：${article.slug}`).toBeTruthy();
        expect(article.title).toBe(articleWinner!.title);
        expect(article.body).toBe(articleWinner!.body);
        expect(
          articleBodies.some((body) => body.includes("文章已发布")),
          "至少一个并发发布应成功",
        ).toBe(true);
        expect((await fetch(`${app.origin}/zh/articles/${article.slug}`)).status).toBe(200);

        const projectPath = `/admin/projects/${projectId}`;
        const projectEditorResponse = await fetch(`${app.origin}${projectPath}`, { headers });
        expect(projectEditorResponse.status).toBe(200);
        const projectEditor = await projectEditorResponse.text();
        const saveFields = formHiddenFields(projectEditor, "admin-project-form");
        const publishFields = formHiddenFields(projectEditor, "admin-project-action");

        const [saveResponse, publishResponse] = await Promise.all([
          submitProjectAction(app, projectPath, saveFields, {
            id: projectId,
            slug: savedProjectSlug,
            name: "并发保存名称",
            description: "保存与发布同时到达时仍保留已提交内容。",
            type: "实验项目",
            cardTarget: "INTERNAL",
            url: "",
            coverImage: "",
            body: "## 并发保存正文",
            contentLanguage: "zh",
          }),
          submitProjectAction(app, projectPath, publishFields, { id: projectId }),
        ]);
        const projectBodies = await Promise.all([saveResponse.text(), publishResponse.text()]);
        expect(saveResponse.status, projectBodies[0]).toBe(200);
        expect(publishResponse.status, projectBodies[1]).toBe(200);

        const publishedProject = await database.query<{
          slug: string;
          status: string;
          firstPublishedAt: Date | null;
          name: string;
          body: string;
        }>(`SELECT "slug", "status", "firstPublishedAt", "name", "body" FROM "Project" WHERE "id" = $1`, [projectId]);
        const project = publishedProject.rows[0];
        expect(project.status, projectBodies.join("\n")).toBe("PUBLISHED");
        expect(project.firstPublishedAt, "作品首次发布应写入首次发布时间").toBeInstanceOf(Date);
        expect([initialProjectSlug, savedProjectSlug]).toContain(project.slug);
        if (project.slug === savedProjectSlug) {
          expect(project.name, "保存提交的地址与字段应属于同一数据库状态").toBe("并发保存名称");
          expect(project.body).toBe("## 并发保存正文");
        }

        const publishedAt = project.firstPublishedAt!.toISOString();
        const currentEditorResponse = await fetch(`${app.origin}${projectPath}`, { headers });
        const currentEditor = await currentEditorResponse.text();
        const currentSaveFields = formHiddenFields(currentEditor, "admin-project-form");
        const saveAfterPublish = await submitProjectAction(app, projectPath, currentSaveFields, {
          id: projectId,
          slug: `changed-${suffix}`,
          name: "发布后正常编辑名称",
          description: "已发布作品仍可正常编辑公开字段。",
          type: "实验项目",
          cardTarget: "INTERNAL",
          url: "",
          coverImage: "",
          body: "## 更新后的公开正文",
          contentLanguage: "zh",
        });
        expect(saveAfterPublish.status, await saveAfterPublish.text()).toBe(200);

        const afterEdit = await database.query<{
          slug: string;
          status: string;
          firstPublishedAt: Date | null;
          name: string;
        }>(`SELECT "slug", "status", "firstPublishedAt", "name" FROM "Project" WHERE "id" = $1`, [projectId]);
        expect(afterEdit.rows[0]?.slug, "首次发布后编辑不能改写作品地址").toBe(project.slug);
        expect(afterEdit.rows[0]?.status).toBe("PUBLISHED");
        expect(afterEdit.rows[0]?.firstPublishedAt?.toISOString()).toBe(publishedAt);

        const publicProject = await fetch(`${app.origin}/zh/projects/${project.slug}`);
        expect(publicProject.status).toBe(200);
        expect(await publicProject.text()).toMatch(/发布后正常编辑名称/);
      } finally {
        if (triggerInstalled) {
          await database.query(`
            DROP TRIGGER IF EXISTS "test_pause_article_race" ON "Article";
            DROP TRIGGER IF EXISTS "test_pause_project_race" ON "Project";
            DROP FUNCTION IF EXISTS "test_pause_content_race"();
          `);
        }
        await database.query(`DELETE FROM "Article" WHERE "id" = $1`, [articleId]);
        await database.query(`DELETE FROM "Project" WHERE "id" = $1`, [projectId]);
      }
    });
  });

  test("文章和站内作品的详情、真实 404 与 sitemap 使用同一公开资格", async () => {
    await app.withDatabase(async (database) => {
      const suffix = randomUUID();
      const articles = [
        {
          id: `eligibility-article-no-language-${suffix}`,
          slug: `eligibility-no-language-${suffix}`,
          language: null,
          firstPublishedAt: new Date(),
        },
        {
          id: `eligibility-article-empty-language-${suffix}`,
          slug: `eligibility-empty-language-${suffix}`,
          language: "",
          firstPublishedAt: new Date(),
        },
        {
          id: `eligibility-article-invalid-language-${suffix}`,
          slug: `eligibility-invalid-language-${suffix}`,
          language: "fr",
          firstPublishedAt: new Date(),
        },
        {
          id: `eligibility-article-no-date-${suffix}`,
          slug: `eligibility-no-date-${suffix}`,
          language: "zh",
          firstPublishedAt: null,
        },
        {
          id: `eligibility-article-no-slug-${suffix}`,
          slug: null,
          language: "zh",
          firstPublishedAt: new Date(),
        },
      ];
      const projects = [
        {
          id: `eligibility-project-no-body-${suffix}`,
          slug: `eligibility-no-body-${suffix}`,
          body: null,
          language: "zh",
          firstPublishedAt: new Date(),
          external: false,
        },
        {
          id: `eligibility-project-empty-body-${suffix}`,
          slug: `eligibility-empty-body-${suffix}`,
          body: "",
          language: "zh",
          firstPublishedAt: new Date(),
          external: false,
        },
        {
          id: `eligibility-project-empty-language-${suffix}`,
          slug: `eligibility-empty-language-${suffix}`,
          body: "## 正文",
          language: "",
          firstPublishedAt: new Date(),
          external: false,
        },
        {
          id: `eligibility-project-invalid-language-${suffix}`,
          slug: `eligibility-invalid-language-${suffix}`,
          body: "## 正文",
          language: "fr",
          firstPublishedAt: new Date(),
          external: false,
        },
        {
          id: `eligibility-project-no-date-${suffix}`,
          slug: `eligibility-no-date-${suffix}`,
          body: "## 正文",
          language: "zh",
          firstPublishedAt: null,
          external: false,
        },
        {
          id: `eligibility-project-external-${suffix}`,
          slug: `eligibility-external-${suffix}`,
          body: "## 外部作品内容",
          language: "zh",
          firstPublishedAt: new Date(),
          external: true,
        },
      ];

      try {
        for (const article of articles) {
          await database.query(
            `INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "status", "firstPublishedAt", "updatedAt")
             VALUES ($1, $2, '资格测试文章', '摘要', $3, '## 正文', 'PUBLISHED', $4, NOW())`,
            [article.id, article.slug, article.language, article.firstPublishedAt],
          );
        }
        for (const project of projects) {
          await database.query(
            `INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "url", "status", "firstPublishedAt", "updatedAt")
             VALUES ($1, $2, '资格测试作品', '摘要', '实验项目', $3, $4, $5, $6, 'PUBLISHED', $7, NOW())`,
            [
              project.id,
              project.slug,
              project.body,
              project.language,
              project.external ? "EXTERNAL" : "INTERNAL",
              project.external ? "https://example.com/eligibility" : null,
              project.firstPublishedAt,
            ],
          );
        }

        for (const locale of ["zh", "en"] as const) {
          for (const article of articles.filter((item): item is typeof item & { slug: string } => Boolean(item.slug))) {
            const response = await fetch(`${app.origin}/${locale}/articles/${article.slug}`);
            expect(response.status, `${locale}/${article.slug} 不具备文章详情资格`).toBe(404);
          }
          for (const project of projects) {
            const response = await fetch(`${app.origin}/${locale}/projects/${project.slug}`);
            expect(response.status, `${locale}/${project.slug} 不具备站内作品详情资格`).toBe(404);
          }
        }

        const sitemap = await (await fetch(`${app.origin}/sitemap.xml`)).text();
        for (const article of articles) {
          expect(sitemap).not.toContain(article.slug ?? article.id);
        }
        for (const project of projects) {
          expect(sitemap).not.toContain(project.slug);
        }
        expect(sitemap, "有效文章仍应进入 sitemap").toContain("/en/articles/published-article");
        expect(sitemap, "有效站内作品仍应进入 sitemap").toContain("/zh/projects/published-internal-project");

        const projectList = await (await fetch(`${app.origin}/zh/projects`)).text();
        expect(projectList).toMatch(/个人网站/);
        expect(projectList, "外链作品仍应显示在作品列表").toContain("https://example.com");
        const home = await (await fetch(`${app.origin}/zh`)).text();
        expect(home, "已精选的外链作品仍可显示在首页").toContain("https://example.com");
      } finally {
        await database.query(`DELETE FROM "Article" WHERE "id" = ANY($1::text[])`, [articles.map(({ id }) => id)]);
        await database.query(`DELETE FROM "Project" WHERE "id" = ANY($1::text[])`, [projects.map(({ id }) => id)]);
      }
    });
  });

  test("站长可以管理文章，并通过 Server Action 完成发布生命周期", async () => {
    const headers = { cookie: app.ownerCookieHeader };
    const listResponse = await fetch(`${app.origin}/admin/articles`, { headers });
    const list = await listResponse.text();

    expect(listResponse.status).toBe(200);
    expect(list).toMatch(/文章管理/);

    const editorResponse = await fetch(`${app.origin}/admin/articles/new`, { headers });
    const editor = await editorResponse.text();

    expect(editorResponse.status).toBe(200);
    expect(editor).toMatch(/保存草稿/);
    expect(editor).toMatch(/发布文章/);
    expect(editor).toMatch(/data-confirm="确认首次发布到 \/articles\/… 吗？"/);

    const invalidPublish = await submitArticleForm(app, "/admin/articles/new", editor, "publish", {
      title: "未完成时保留的标题",
      excerpt: "未完成时保留的摘要",
    });
    const invalidPublishBody = await invalidPublish.text();
    expect(
      invalidPublish.status,
      `表单响应异常：${invalidPublishBody.slice(0, 1000)}\n表单：${editor.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0].slice(0, 1600)}\nNext：${app.getServerOutput().slice(-2_000)}`,
    ).toBe(200);
    for (const missing of ["标题", "摘要", "正文语言", "正文", "文章网址"]) {
      expect(invalidPublishBody).toMatch(new RegExp(missing));
    }
    expect(invalidPublishBody).toMatch(/未完成时保留的标题/);
    expect(invalidPublishBody).toMatch(/未完成时保留的摘要/);

    const draftResponse = await submitArticleForm(app, "/admin/articles/new", editor, "save", {
      title: "工单四十测试文章",
    });
    const draftPath = redirectPath(draftResponse, app.origin);
    expect(draftPath?.startsWith("/admin/articles/"), "保存草稿后应进入文章编辑页").toBe(true);
    const createdArticleId = draftPath!.split("/").at(-1)!;

    try {
      const draftEditorResponse = await fetch(`${app.origin}${draftPath}`, { headers });
      expect(draftEditorResponse.status).toBe(200);
      const draftEditor = await draftEditorResponse.text();
      expect(draftEditor).toMatch(/保存草稿/);

      await app.withDatabase(async (failureDatabase) => {
        await failureDatabase.query(
          `ALTER TABLE "Article" ADD CONSTRAINT "article_save_test_failure" CHECK ("title" <> 'article-save-failure-test')`,
        );
        try {
          const failedSaveResponse = await submitArticleForm(app, draftPath!, draftEditor, "save", {
            title: "article-save-failure-test",
          });
          const failedSaveBody = await failedSaveResponse.text();
          expect(failedSaveResponse.status).toBe(200);
          expect(failedSaveBody).toMatch(/保存失败，请稍后重试/);
          expect(failedSaveBody).toMatch(/article-save-failure-test/);

          const unchangedDraft = await failureDatabase.query<{ title: string }>(
            `SELECT "title" FROM "Article" WHERE "id" = $1`,
            [createdArticleId],
          );
          expect(unchangedDraft.rows[0]?.title).toBe("工单四十测试文章");
        } finally {
          await failureDatabase.query(`ALTER TABLE "Article" DROP CONSTRAINT "article_save_test_failure"`);
        }
      });

      const duplicateSlugResponse = await submitArticleForm(app, draftPath!, draftEditor, "publish", {
        title: "工单四十测试文章",
        excerpt: "用于验证失败后保留表单。",
        bodyLanguage: "zh",
        body: "## 发布正文\n\n正文中的测试内容。",
        slug: "published-article",
      });
      const duplicateSlugBody = await duplicateSlugResponse.text();
      expect(duplicateSlugResponse.status).toBe(200);
      expect(duplicateSlugBody).toMatch(/这个网址已被其他文章使用/);
      expect(duplicateSlugBody).toMatch(/工单四十测试文章/);

      const slug = `issue-40-${Date.now()}`;
      const publishedResponse = await submitArticleForm(app, draftPath!, draftEditor, "publish", {
        title: "工单四十测试文章",
        excerpt: "用于验证公开发布和撤下恢复。",
        bodyLanguage: "zh",
        body: "## 发布正文\n\n正文中的测试内容。",
        slug,
      });
      const publishedResponseBody = await publishedResponse.text();
      expect(publishedResponse.status).toBe(200);
      expect(publishedResponseBody).toMatch(/文章已发布/);
      const publishedPath = draftPath!;

      const firstPublicResponse = await fetch(`${app.origin}/zh/articles/${slug}`);
      expect(firstPublicResponse.status).toBe(200);
      expect(await firstPublicResponse.text()).toMatch(/发布正文/);
      const firstListResponse = await fetch(`${app.origin}/zh/articles`);
      expect(await firstListResponse.text()).toMatch(/工单四十测试文章/);

      const firstPublishedAt = await app.withDatabase(async (database) => {
        const firstPublication = await database.query<{ firstPublishedAt: Date | null }>(
          `SELECT "firstPublishedAt" FROM "Article" WHERE "slug" = $1`,
          [slug],
        );
        return firstPublication.rows[0]?.firstPublishedAt ?? null;
      });
      expect(firstPublishedAt, "首次发布应记录时间").toBeInstanceOf(Date);

      const publishedEditorResponse = await fetch(`${app.origin}${publishedPath}`, { headers });
      const publishedEditor = await publishedEditorResponse.text();
      expect(publishedEditor).toMatch(/保存并立即公开/);
      expect(publishedEditor).toMatch(/data-confirm="保存后文章将立即更新到公开页面/);
      expect(publishedEditor).toMatch(/撤下文章/);
      expect(publishedEditor).toMatch(/data-confirm="撤下后文章会从公开列表和收录入口移除/);
      expect(publishedEditor).not.toMatch(/name="intent" value="publish"/);

      const updatedTitle = "工单四十测试文章已更新";
      const savedPublishedResponse = await submitArticleForm(app, publishedPath, publishedEditor, "save", {
        title: updatedTitle,
        excerpt: "已更新的公开摘要。",
      });
      const savedPublishedBody = await savedPublishedResponse.text();
      expect(savedPublishedResponse.status).toBe(200);
      expect(savedPublishedBody).toMatch(/文章已保存/);

      const savedPublishedEditorResponse = await fetch(`${app.origin}${publishedPath}`, { headers });
      const savedPublishedEditor = await savedPublishedEditorResponse.text();
      expect(savedPublishedEditor).toMatch(/已发布/);
      expect(savedPublishedEditor).toMatch(new RegExp(updatedTitle));

      const savedPublicResponse = await fetch(`${app.origin}/zh/articles/${slug}`);
      expect(savedPublicResponse.status).toBe(200);
      const savedPublicBody = await savedPublicResponse.text();
      expect(savedPublicBody).toMatch(new RegExp(updatedTitle));
      expect(savedPublicBody).toMatch(/已更新的公开摘要/);

      const changedSlug = await submitArticleForm(app, publishedPath, savedPublishedEditor, "save", {
        slug: `${slug}-changed`,
      });
      expect(changedSlug.status).toBe(200);
      expect(await changedSlug.text()).toMatch(/文章发布后网址固定/);

      const withdrawnResponse = await submitArticleForm(app, publishedPath, savedPublishedEditor, "withdraw", {
        coverImageKey: "not-a-media-key",
      });
      const withdrawnBody = await withdrawnResponse.text();
      expect(withdrawnResponse.status).toBe(200);
      expect(withdrawnBody).toMatch(/文章已撤下/);

      for (const locale of ["zh", "en"] as const) {
        for (const method of ["GET", "HEAD"] as const) {
          const response = await fetch(`${app.origin}/${locale}/articles/${slug}`, { method });
          const body = method === "GET" ? await response.text() : "";
          expect(
            response.status,
            `${method} ${locale}/articles/${slug} 应返回 404；收到 ${response.status}\n${app.getServerOutput().slice(-4_000)}`,
          ).toBe(404);
          if (method === "GET") {
            expect(body).toMatch(locale === "zh" ? /文章不存在/ : /Article not found/);
            expect(body).not.toMatch(/工单四十测试文章|发布正文/);
          }
        }
        const withdrawnListResponse = await fetch(`${app.origin}/${locale}/articles`);
        expect(withdrawnListResponse.status).toBe(200);
        expect(await withdrawnListResponse.text()).not.toMatch(/工单四十测试文章/);
      }

      const withdrawnEditorResponse = await fetch(`${app.origin}${publishedPath}`, { headers });
      const withdrawnEditor = await withdrawnEditorResponse.text();
      expect(withdrawnEditor).toMatch(/重新发布/);
      const republishResponse = await submitArticleForm(app, publishedPath, withdrawnEditor, "publish");
      const republishBody = await republishResponse.text();
      expect(republishResponse.status).toBe(200);
      expect(republishBody).toMatch(/文章已发布/);

      const republishedResponse = await fetch(`${app.origin}/en/articles/${slug}`);
      expect(republishedResponse.status).toBe(200);
      const republished = await republishedResponse.text();
      expect(republished).toMatch(new RegExp(updatedTitle));
      const republishedListResponse = await fetch(`${app.origin}/en/articles`);
      expect(await republishedListResponse.text()).toMatch(new RegExp(updatedTitle));

      await app.withDatabase(async (database) => {
        const finalRecord = await database.query<{
          slug: string;
          status: string;
          title: string;
          firstPublishedAt: Date | null;
        }>(`SELECT "slug", "status", "title", "firstPublishedAt" FROM "Article" WHERE "id" = $1`, [createdArticleId]);
        expect(finalRecord.rows[0]?.slug).toBe(slug);
        expect(finalRecord.rows[0]?.status, "Server Action 应完成撤下后的再次发布").toBe("PUBLISHED");
        expect(finalRecord.rows[0]?.title).toBe(updatedTitle);
        expect(finalRecord.rows[0]?.firstPublishedAt?.toISOString()).toBe(firstPublishedAt!.toISOString());
      });
    } finally {
      await app.withDatabase(async (database) => {
        await database.query(`DELETE FROM "Article" WHERE "id" = $1`, [createdArticleId]);
      });
    }
  });

  test("删除文章中间页内容时保留页码和筛选", async ({ browser }) => {
    await app.withDatabase(async (database) => {
      try {
        const count = Number(
          (await database.query<{ count: string }>(`SELECT count(*) FROM "Article" WHERE "status" = 'DRAFT'`)).rows[0]
            .count,
        );
        const extra = 21 - (count % 10);
        for (let i = 0; i < extra; i++) {
          await database.query(
            `INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, 'DRAFT', $3)`,
            [`issue72-middle-${i}`, `中间页文章${i}`, new Date(2100, 0, i + 1)],
          );
        }

        const context = await app.createAuthenticatedContext(browser);
        try {
          const page = await context.newPage();
          await page.goto(`${app.origin}/admin/articles?status=DRAFT&selection=UNFEATURED&page=2`);
          const row = page.getByRole("row", { name: /中间页文章/ }).first();
          const title = await row.getByRole("rowheader").innerText();
          await row.getByRole("button", { name: "操作" }).click();
          await page.getByRole("menuitem", { name: "永久删除" }).click();
          await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
          await expect(page.getByRole("alertdialog")).toBeHidden();
          await expect(page.getByRole("rowheader", { name: title, exact: true })).toBeHidden();
          const currentUrl = new URL(page.url());
          expect(currentUrl.searchParams.get("page")).toBe("2");
          expect(currentUrl.searchParams.get("status")).toBe("DRAFT");
          expect(currentUrl.searchParams.get("selection")).toBe("UNFEATURED");
        } finally {
          await context.close();
        }
      } finally {
        await database.query(`DELETE FROM "Article" WHERE "id" LIKE 'issue72-middle-%'`);
      }
    });
  });
});
