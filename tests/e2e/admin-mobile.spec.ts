import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import {
  createSignedSessionCookie,
  createTestUser,
  startIsolatedE2EServer,
  type IsolatedE2EServer,
} from "./isolated-server";

const ownerEmail = "mobile-owner@example.test";
const authSecret = randomUUID();
const evidenceDir = process.env.ADMIN_MOBILE_EVIDENCE;

function toChromiumDeviceOptions(
  device: (typeof devices)[string],
  viewportOverride?: { width: number; height: number },
) {
  const options: Partial<(typeof devices)[string]> = { ...device };
  // 保持与原测试一致，在 Chromium 下模拟各移动设备的视口、DPR 与触控能力。
  delete options.defaultBrowserType;
  if (viewportOverride) {
    options.viewport = viewportOverride;
  }
  return options;
}

const mobileProfiles = [
  ["iphone-se-320", toChromiumDeviceOptions(devices["iPhone SE"], { width: 320, height: 568 })],
  ["pixel-7", toChromiumDeviceOptions(devices["Pixel 7"])],
] as const;

async function snapshot(page: Page, name: string) {
  if (evidenceDir) {
    await page.screenshot({ path: join(evidenceDir, `${name}.png`), animations: "disabled" });
  }
}

async function assertWithinViewport(page: Page) {
  const width = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(width.document, "后台页面撑宽了视口").toBe(width.viewport);
}

async function selectOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).tap();
  await page.getByRole("option", { name: option, exact: true }).tap();
}

async function confirmAlertDialog(page: Page, action: string, message: RegExp, confirm = true) {
  await page.getByRole("button", { name: action, exact: true }).tap();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  expect(await dialog.textContent()).toMatch(message);
  const actionButton = dialog.locator(
    confirm ? '[data-slot="alert-dialog-action"]' : '[data-slot="alert-dialog-cancel"]',
  );
  const bounds = await actionButton.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport!.height);
  await actionButton.tap();
  await expect(dialog).toBeHidden();
}

async function fetchPublicStatus(origin: string, path: string, expected: number) {
  const response = await fetch(`${origin}${path}`, { redirect: "manual" });
  expect(response.status).toBe(expected);
  return response.text();
}

test.describe("后台桌面端与移动端交互 E2E", () => {
  test.describe.configure({ mode: "default" });

  let app: IsolatedE2EServer | undefined;
  let ownerCookie: ReturnType<typeof createSignedSessionCookie>;
  let visitorCookie: ReturnType<typeof createSignedSessionCookie>;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    if (evidenceDir) {
      await mkdir(evidenceDir, { recursive: true });
    }

    const ownerToken = randomUUID();
    const visitorToken = randomUUID();

    app = await startIsolatedE2EServer({
      dirPrefix: "lawson-admin-mobile-e2e-",
      projectPrefix: "lawson-admin-mobile",
      env: {
        BETTER_AUTH_URL: "__ORIGIN__",
        BETTER_AUTH_SECRET: authSecret,
        GOOGLE_CLIENT_ID: "test-google-client-id",
        GOOGLE_CLIENT_SECRET: "test-google-client-secret",
        ADMIN_EMAILS: ownerEmail,
        MEDIA_DRIVER: "local",
      },
      seed: async (db) => {
        await createTestUser(db, {
          name: "移动端测试账号",
          email: ownerEmail,
          sessionToken: ownerToken,
        });
        await createTestUser(db, {
          name: "移动端测试账号",
          email: "mobile-visitor@example.test",
          sessionToken: visitorToken,
        });
        await db.query(`INSERT INTO "Tag" ("id", "name") VALUES ($1, $2)`, [randomUUID(), "移动端测试"]);
      },
    });

    ownerCookie = createSignedSessionCookie(ownerToken, authSecret, app.origin);
    visitorCookie = createSignedSessionCookie(visitorToken, authSecret, app.origin);

    // 关闭开发工具浮标，避免覆盖 320px 视口中的表单按钮。
    await fetch(`${app.origin}/__nextjs_disable_dev_indicator`, { method: "POST" }).catch(() => {});
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await app?.stop();
  });

  test.describe("匿名权限校验", { tag: ["@mobile"] }, () => {
    test.use(mobileProfiles[0][1]);

    test("匿名与非站长不能读取后台入口及新建页面", async ({ page }) => {
      test.setTimeout(90_000);
      const { origin } = app!;
      for (const path of ["/admin", "/admin/articles/new", "/admin/projects/new"]) {
        const anonymous = await fetch(`${origin}${path}`, { redirect: "manual" });
        expect(anonymous.status).toBe(307);
        expect(anonymous.headers.get("location")).toBe("/zh?next=%2Fadmin");
        const visitor = await fetch(`${origin}${path}`, {
          headers: { cookie: visitorCookie.header },
          redirect: "manual",
        });
        expect(visitor.status).toBe(404);
      }

      await page.goto(`${origin}/admin`);
      await page.waitForURL((url) => url.pathname === "/zh" && url.searchParams.get("next") === "/admin");
      await snapshot(page, "iphone-se-320-anonymous-redirect");
    });
  });

  test.describe("桌面侧栏状态", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("桌面切换路由后保留侧栏展开和折叠状态", async ({ context, page }) => {
      test.setTimeout(90_000);
      const { origin } = app!;
      await context.addCookies([
        { name: ownerCookie.name, value: ownerCookie.value, url: origin, httpOnly: true },
      ]);
      page.setDefaultTimeout(12_000);

      await page.goto(`${origin}/admin`);
      const navigation = page.getByRole("navigation", { name: "后台导航" });
      const sidebar = page.locator('[data-slot="sidebar"][data-state]');
      await expect(sidebar.and(page.locator('[data-state="expanded"]'))).toBeVisible();

      await navigation.getByRole("link", { name: "文章管理" }).click();
      await expect(page.getByRole("heading", { name: "文章管理" })).toBeVisible();
      expect(await sidebar.getAttribute("data-state")).toBe("expanded");

      await page.getByRole("button", { name: "切换侧栏" }).click();
      await expect(sidebar.and(page.locator('[data-state="collapsed"]'))).toBeVisible();

      await navigation.getByRole("link", { name: "作品管理" }).click();
      await expect(page.getByRole("heading", { name: "作品管理" })).toBeVisible();
      expect(await sidebar.getAttribute("data-state")).toBe("collapsed");
    });
  });

  for (const [name, profile] of mobileProfiles) {
    test.describe(`${name} 移动端后台流程`, { tag: ["@mobile"] }, () => {
      test.use(profile);

      test.beforeEach(async ({ context, page }) => {
        const { origin } = app!;
        await context.addCookies([
          { name: ownerCookie.name, value: ownerCookie.value, url: origin, httpOnly: true },
        ]);
        page.setDefaultTimeout(12_000);
      });

      test(`${name} 侧栏触摸导航、手动关闭与返回`, async ({ page }) => {
        test.setTimeout(90_000);
        const { origin } = app!;
        const viewport = profile.viewport!;

        await page.goto(`${origin}/admin`);
        await expect(page.getByRole("heading", { name: "首页设置" })).toBeVisible();
        await assertWithinViewport(page);

        const toggle = page.getByRole("button", { name: "切换侧栏" });
        const drawer = page.getByRole("dialog");

        for (const [label, path] of [
          ["文章管理", "articles"],
          ["作品管理", "projects"],
        ] as const) {
          await toggle.tap();
          await expect(drawer).toBeVisible();
          await snapshot(page, `${name}-navigation`);
          await drawer.getByRole("link", { name: label }).tap();
          await page.waitForURL(`${origin}/admin/${path}`);
          try {
            await expect(drawer).toBeHidden({ timeout: 3_000 });
          } catch (error) {
            await snapshot(page, `${name}-drawer-after-navigation`);
            throw error;
          }
          await expect(page.getByRole("heading", { name: label })).toBeVisible();
          await assertWithinViewport(page);
        }

        await snapshot(page, `${name}-projects-after-navigation`);
        await toggle.tap();
        await expect(drawer).toBeVisible();
        await page.touchscreen.tap(viewport.width - 8, viewport.height / 2);
        await expect(drawer).toBeHidden();
        expect(page.url()).toBe(`${origin}/admin/projects`);

        await toggle.tap();
        await expect(drawer).toBeVisible();
        await page.goBack();
        await page.waitForURL(`${origin}/admin/articles`);
        await expect(drawer).toBeHidden();
        await expect(page.getByRole("heading", { name: "文章管理" })).toBeVisible();

        await toggle.tap();
        await expect(
          drawer.getByRole("link", { name: "文章管理" }).and(page.locator('[aria-current="page"]')),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
      });

      test(`${name} 文章草稿、校验、发布、更新与撤下`, async ({ page }) => {
        test.setTimeout(90_000);
        const { origin } = app!;
        const slug = `${name}-article`;
        const title = `${name} 移动文章`;
        const path = `/zh/articles/${slug}`;

        await page.goto(`${origin}/admin/articles`);
        await page.getByRole("link", { name: "新建文章" }).tap();

        const articleForm = page.locator("form.article-editor:visible");
        const titleField = articleForm.getByLabel("标题", { exact: true });
        const slugField = articleForm.getByLabel("文章网址", { exact: true });

        await titleField.fill(title);
        await page.getByRole("button", { name: "保存草稿" }).tap();
        await page.waitForURL(/\/admin\/articles\/(?!new$)[^/]+$/);
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        await fetchPublicStatus(origin, path, 404);
        await assertWithinViewport(page);

        await slugField.fill(slug);
        await confirmAlertDialog(page, "发布文章", new RegExp(slug));
        const validation = page.getByRole("alert").filter({ hasText: "请先补齐" });
        await expect(validation).toBeVisible();
        expect(await validation.textContent()).toMatch(/摘要[\s\S]*正文语言[\s\S]*正文 Markdown/);
        await expect(titleField).toHaveValue(title);
        await validation.scrollIntoViewIfNeeded();
        await snapshot(page, `${name}-article-validation`);

        await articleForm.getByLabel("摘要").fill("移动端回归摘要");
        await page.getByRole("checkbox", { name: "移动端测试" }).tap();
        await articleForm.getByRole("combobox", { name: /^正文语言/ }).tap();
        await page.getByRole("option", { name: "简体中文", exact: true }).tap();
        await articleForm.getByLabel("正文 Markdown", { exact: true }).fill("## 移动端正文");

        await confirmAlertDialog(page, "发布文章", new RegExp(slug), false);
        await fetchPublicStatus(origin, path, 404);
        await confirmAlertDialog(page, "发布文章", new RegExp(slug));
        await expect(page.getByRole("button", { name: "保存并立即公开" })).toBeVisible();
        expect(await fetchPublicStatus(origin, path, 200)).toMatch(/移动端正文/);
        expect(await slugField.getAttribute("readonly")).toBe("");

        await articleForm.getByLabel("正文 Markdown", { exact: true }).fill("## 更新后的移动端正文");
        await confirmAlertDialog(page, "保存并立即公开", /立即更新/);
        await expect(page.getByRole("status").filter({ hasText: "文章已保存" })).toBeVisible();
        expect(await fetchPublicStatus(origin, path, 200)).toMatch(/更新后的移动端正文/);

        await confirmAlertDialog(page, "撤下文章", /撤下/);
        await expect(page.getByRole("button", { name: "重新发布" })).toBeVisible();
        await fetchPublicStatus(origin, path, 404);

        await confirmAlertDialog(page, "重新发布", /重新发布/);
        await expect(page.getByRole("button", { name: "保存并立即公开" })).toBeVisible();
        expect(await fetchPublicStatus(origin, path, 200)).toMatch(/更新后的移动端正文/);
      });

      test(`${name} 作品草稿、校验、发布、更新与撤下`, async ({ page }) => {
        test.setTimeout(90_000);
        const { origin } = app!;
        const slug = `${name}-project`;
        const title = `${name} 移动作品`;
        const path = `/zh/projects/${slug}`;
        const nameField = page.getByRole("textbox", { name: "标题", exact: true });
        const description = page.getByRole("textbox", { name: "简介", exact: true });

        await page.goto(`${origin}/admin/projects`);
        await page.getByRole("link", { name: "新建作品" }).tap();
        await nameField.fill(title);
        await page.getByRole("textbox", { name: "作品地址（slug）", exact: true }).fill(slug);
        await page.getByRole("button", { name: "保存草稿" }).tap();
        await page.waitForURL(/\/admin\/projects\/(?!new$)[^/]+$/);
        await fetchPublicStatus(origin, path, 404);
        await assertWithinViewport(page);

        await confirmAlertDialog(page, "确认地址并发布", new RegExp(slug));
        const publicationError = page.getByRole("status").filter({ hasText: "发布前请补齐" });
        await expect(publicationError).toBeVisible();
        expect(await publicationError.textContent()).toMatch(/简介.*类型.*项目正文.*正文语言/);

        await description.fill("移动端作品简介");
        await selectOption(page, "类型", "开发工具");
        await page.getByRole("textbox", { name: "项目正文（Markdown）" }).fill("## 移动项目正文");
        await selectOption(page, "正文语言", "简体中文");
        await page.getByRole("button", { name: "保存草稿" }).tap();
        await expect(page.getByRole("status").filter({ hasText: "作品草稿已保存" })).toBeVisible();

        await confirmAlertDialog(page, "确认地址并发布", new RegExp(slug), false);
        await fetchPublicStatus(origin, path, 404);
        await confirmAlertDialog(page, "确认地址并发布", new RegExp(slug));

        const update = "保存并更新公开内容";
        await expect(page.getByRole("button", { name: update })).toBeVisible();
        expect(await fetchPublicStatus(origin, path, 200)).toMatch(/移动项目正文/);
        expect(await page.getByRole("textbox", { name: /作品地址（slug）/ }).getAttribute("readonly")).toBe("");

        await nameField.fill(`${title} 已修改`);
        await selectOption(page, "类型", "开源项目");
        await description.fill("");
        await confirmAlertDialog(page, update, /立即更新公开作品/);
        const updateError = page.getByRole("status").filter({ hasText: "更新公开作品前请补齐：简介" });
        await expect(updateError).toBeVisible();
        await snapshot(page, `${name}-project-validation`);
        await nameField.scrollIntoViewIfNeeded();
        await snapshot(page, `${name}-project-title-after-validation`);

        await expect(nameField).toHaveValue(`${title} 已修改`);
        await expect(description).toHaveValue("");
        expect(await page.getByRole("combobox", { name: "类型", exact: true }).textContent()).toMatch(/开源项目/);
        expect(await fetchPublicStatus(origin, path, 200)).not.toMatch(/已修改/);

        await description.fill("移动端作品简介已修正");
        await confirmAlertDialog(page, update, /立即更新公开作品/);
        await expect(page.getByRole("status").filter({ hasText: "作品草稿已保存" })).toBeVisible();
        const updatedProject = await fetchPublicStatus(origin, path, 200);
        expect(updatedProject).toMatch(/移动端作品简介已修正/);
        expect(updatedProject).toMatch(/已修改/);

        await confirmAlertDialog(page, "撤下作品", /撤下/);
        await expect(page.getByRole("button", { name: "重新发布" })).toBeVisible();
        await fetchPublicStatus(origin, path, 404);

        await confirmAlertDialog(page, "重新发布", /重新发布/);
        await expect(page.getByRole("button", { name: update })).toBeVisible();
        expect(await fetchPublicStatus(origin, path, 200)).toMatch(/移动端作品简介已修正/);
      });
    });
  }
});
