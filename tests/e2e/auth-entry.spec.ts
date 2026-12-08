import { expect, test } from "./fixtures/public-site.ts";

test.describe("公开登录入口、未配置 OAuth 降级与后台鉴权拦截", () => {
  test.describe.configure({ mode: "default" });

  test("公开首页提供可关闭的可选登录提示", async ({ publicSite }) => {
    const { response, html } = await publicSite.fetchHtml("/zh");

    expect(response.status).toBe(200);
    expect(html).toMatch(/继续匿名浏览/);
    expect(html).toMatch(/使用 Google 登录/);
    expect(html).toMatch(/关闭登录提示/);
  });

  test("未配置 Google OAuth 时登录状态按匿名返回", async ({ publicSite }) => {
    const response = await publicSite.fetchPath("/api/auth/get-session");

    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  test("未配置 Google OAuth 时登录失败不会中断匿名浏览", async ({ publicSite }) => {
    const response = await publicSite.fetchPath("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "google", callbackURL: `${publicSite.origin}/zh` }),
    });

    expect(response.status).toBe(503);
    const home = await publicSite.fetchPath("/zh");
    expect(home.status).toBe(200);
  });

  test("未登录访问后台会被引导回公开登录入口", { tag: ["@smoke"] }, async ({ publicSite }) => {
    const response = await publicSite.fetchPath("/admin", { redirect: "manual" });
    const location = response.headers.get("location");
    expect(location).toBeTruthy();

    const destination = new URL(location!, publicSite.origin);
    expect(response.status).toBe(307);
    expect(destination.pathname).toBe("/zh");
    expect(destination.searchParams.get("next")).toBe("/admin");
  });
});
