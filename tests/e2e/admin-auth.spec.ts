import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import {
  createSessionAuth,
  createTestUser,
  startIsolatedApp,
  type IsolatedAppHandle,
} from "./fixtures/isolated-app";

const AUTH_SECRET = "e2e-admin-auth-secret-with-at-least-32-characters";
const OWNER_EMAIL = "owner@example.test";
const OWNER_PASSWORD = "owner-valid-password-103";
const LEGACY_VISITOR_TOKEN = "legacy-visitor-session-token";

test.describe("P0-3 站长密码登录与 /admin 权限隔离", () => {
  test.describe.configure({ mode: "serial" });

  let app: IsolatedAppHandle;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    app = await startIsolatedApp({
      dirPrefix: "lawson-e2e-auth-",
      projectPrefix: "lawson-e2e-auth",
      authSecret: AUTH_SECRET,
      adminEmails: OWNER_EMAIL,
      readyPath: "/zh",
      seed: async ({ databaseUrl, db }) => {
        execFileSync("node", ["scripts/owner-password.mjs", OWNER_EMAIL], {
          env: {
            ...process.env,
            DATABASE_URL: databaseUrl,
            ADMIN_EMAILS: OWNER_EMAIL,
          },
          input: `${OWNER_PASSWORD}\n`,
          stdio: "pipe",
          timeout: 60_000,
        });
        await createTestUser(db, {
          name: "遗留普通访客",
          email: "legacy-visitor@example.test",
          sessionToken: LEGACY_VISITOR_TOKEN,
          googleAccountId: "legacy-google-account",
        });
      },
    });
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await app?.stop();
  });

  test("匿名访问重定向至 /admin-login、遗留访客会话与禁用端点被拦截、站长登录退出闭环与错误限流生效", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    // 1. 匿名访问 /admin 重定向到 /admin-login，公开站不再暴露登录按钮
    const anonContext = await browser.newContext();
    try {
      const page = await anonContext.newPage();
      await page.goto(`${app.origin}/admin`);
      await expect(page).toHaveURL(/\/admin-login$/);

      await page.goto(`${app.origin}/zh`);
      await expect(page.getByRole("button", { name: /Google|登录/ })).toHaveCount(0);

      // 2. 公开注册、找回密码和 Google 登录端点全部不可用
      for (const path of [
        "/api/auth/sign-up/email",
        "/api/auth/request-password-reset",
        "/api/auth/reset-password",
      ]) {
        const res = await page.request.post(`${app.origin}${path}`, {
          headers: { origin: app.origin },
          data: { email: "visitor@example.test", password: "password-103", name: "visitor" },
        });
        expect(res.status(), path).not.toBe(200);
      }
      const googleRes = await page.request.post(`${app.origin}/api/auth/sign-in/social`, {
        headers: { origin: app.origin },
        data: { provider: "google", callbackURL: "/" },
      });
      expect(googleRes.status()).not.toBe(200);
    } finally {
      await anonContext.close();
    }

    // 3. 遗留普通访客会话无法访问 /admin（返回 404）且 get-session 返回 null
    const legacyVisitorAuth = createSessionAuth(LEGACY_VISITOR_TOKEN, AUTH_SECRET);
    const visitorContext = await browser.newContext();
    try {
      await visitorContext.addCookies([legacyVisitorAuth.playwrightCookie(app.origin)]);
      const sessionRes = await visitorContext.request.get(`${app.origin}/api/auth/get-session`);
      expect(sessionRes.status()).toBe(200);
      expect(await sessionRes.json()).toBeNull();

      const adminRes = await visitorContext.request.get(`${app.origin}/admin`, {
        maxRedirects: 0,
      });
      expect(adminRes.status()).toBe(404);
    } finally {
      await visitorContext.close();
    }

    // 4. 站长通过 /admin-login 错误密码被拒绝，正确密码登录进入后台并可退出
    const ownerContext = await browser.newContext();
    try {
      const page = await ownerContext.newPage();
      await page.goto(`${app.origin}/admin-login`);
      await page.getByLabel("邮箱").fill(OWNER_EMAIL);
      await page.getByLabel("密码").fill("wrong-password-once");
      await page.getByRole("button", { name: "登录" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "登录失败，请检查邮箱和密码，或稍后重试。" }),
      ).toBeVisible();

      await page.getByLabel("密码").fill(OWNER_PASSWORD);
      await page.getByRole("button", { name: "登录" }).click();
      await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });

      const [signOutRes] = await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes("/api/auth/sign-out") && res.request().method() === "POST",
        ),
        page.getByRole("button", { name: "退出", exact: true }).click(),
      ]);
      expect(signOutRes.status()).toBe(200);

      await page.goto(`${app.origin}/admin`);
      await expect(page).toHaveURL(/\/admin-login$/);

      // 5. 连续错误密码尝试触发 429 限流
      let rateLimited = false;
      for (let i = 0; i < 8; i++) {
        const res = await page.request.post(`${app.origin}/api/auth/sign-in/email`, {
          headers: { origin: app.origin },
          data: { email: OWNER_EMAIL, password: "wrong-password-burst" },
        });
        if (res.status() === 429) {
          rateLimited = true;
          break;
        }
      }
      expect(rateLimited).toBe(true);
    } finally {
      await ownerContext.close();
    }
  });
});
