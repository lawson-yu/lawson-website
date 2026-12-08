import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

test("公开站健康检查与双语文章浏览入口可用", { tag: ["@smoke"] }, async ({ page, request }) => {
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  await expect(health.json()).resolves.toEqual({ status: "ok", database: "ok" });

  await page.goto("/zh");
  await page.getByRole("link", { name: "浏览文章" }).click();
  await expect(page).toHaveURL(/\/zh\/articles$/, { timeout: 15_000 });
  await expect(page.getByRole("searchbox", { name: "搜索文章" })).toBeVisible();

  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/articles$/, { timeout: 15_000 });
  await expect(page.getByRole("searchbox", { name: "Search articles" })).toBeVisible();
});
