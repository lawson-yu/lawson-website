import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  createSessionAuth,
  createTestUser,
  startIsolatedApp,
  type IsolatedAppHandle,
} from "./fixtures/isolated-app";

const ownerEmail = "owner-lifecycle@example.test";
const authSecret = "lawson-p0-lifecycle-e2e-secret-32-bytes";

test.describe("P0-2 站长账号鉴权与文章发布/撤下生命周期", () => {
  let app: IsolatedAppHandle | undefined;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startIsolatedApp({
      dirPrefix: "lawson-lifecycle-e2e-",
      projectPrefix: "lawson-lifecycle-e2e",
      authSecret,
      adminEmails: ownerEmail,
      readyPath: "/zh",
    });
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await app?.stop();
  });

  test("站长新建草稿、发布并在公开站可见，撤下后公开站同步返回 404", async ({ browser }) => {
    test.setTimeout(90_000);
    const { origin, db } = app!;
    const ownerToken = `owner-tok-${randomUUID()}`;
    const slug = `p0-lifecycle-${randomUUID().slice(0, 8)}`;
    const title = "P0 生命周期验收文章";

    await createTestUser(db, {
      name: "Lawson Owner",
      email: ownerEmail,
      sessionToken: ownerToken,
    });
    const ownerAuth = createSessionAuth(ownerToken, authSecret);

    const ownerContext = await browser.newContext();
    const visitorContext = await browser.newContext({ reducedMotion: "reduce" });
    try {
      await ownerContext.addCookies([ownerAuth.playwrightCookie(origin)]);
      const editor = await ownerContext.newPage();

      // 1. 新建草稿，确认公开页 404
      await editor.goto(`${origin}/admin/articles/new`);
      await editor.getByLabel("标题", { exact: true }).fill(title);
      await editor.getByLabel("摘要", { exact: true }).fill("文章发布与撤下生命周期验收摘要。");
      await editor.getByRole("combobox", { name: "正文语言" }).click();
      await editor.getByRole("option", { name: "简体中文" }).click();
      await editor.getByLabel("正文 Markdown").fill("## P0 生命周期正文");
      await editor.getByRole("button", { name: "保存草稿" }).click();
      await editor.waitForURL(
        (url) => url.pathname.startsWith("/admin/articles/") && !url.pathname.endsWith("/new"),
      );
      await editor.getByRole("heading", { name: title, exact: true }).waitFor();

      const publicPath = `/zh/articles/${slug}`;
      expect((await visitorContext.request.get(`${origin}${publicPath}`)).status()).toBe(404);

      // 2. 发布文章，确认公开页 200 且正文可见
      await editor.getByLabel("文章网址").fill(slug);
      await editor.getByRole("button", { name: "发布文章" }).click();
      await editor.getByRole("alertdialog").getByRole("button", { name: "发布文章" }).click();
      const publicLink = editor.getByRole("link", { name: "查看公开页面" });
      const publishError = editor.locator(".article-editor").getByRole("alert");
      await publicLink.or(publishError).first().waitFor();
      expect(await publishError.allTextContents()).toEqual([]);
      expect(await publicLink.getAttribute("href")).toBe(publicPath);

      const visitorPage = await visitorContext.newPage();
      const publishedRes = await visitorPage.goto(`${origin}${publicPath}`);
      expect(publishedRes?.status()).toBe(200);
      await expect(visitorPage.getByRole("heading", { name: title, exact: true })).toBeVisible();

      // 3. 撤下文章，确认公开页同步恢复 404
      await editor.getByRole("button", { name: "撤下文章" }).click();
      await editor.getByRole("alertdialog").getByRole("button", { name: "撤下文章" }).click();
      await expect(editor.getByRole("button", { name: "重新发布" })).toBeVisible();
      expect((await visitorContext.request.get(`${origin}${publicPath}`)).status()).toBe(404);
    } finally {
      await ownerContext.close();
      await visitorContext.close();
    }
  });
});
