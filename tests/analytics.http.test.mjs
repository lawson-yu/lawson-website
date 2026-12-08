import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";

// 仅连接此测试启动的隔离数据库与 Next 服务；采集上游由浏览器替身提供。
async function startFixture(t, websiteId) {
  const server = spawn(process.execPath, ["tests/public-fixture.server.mjs"], {
    env: { ...process.env, UMAMI_WEBSITE_ID: websiteId, TEST_ANALYTICS_FIXTURE: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await exited;
    }
  });
  return new Promise((resolve, reject) => {
    let output = "";
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/fixture 已就绪：(http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    server.once("exit", () => reject(new Error(`测试服务提前退出：${output}`)));
  });
}

test("公开页面的访问分析去除查询参数并按作品归集", { timeout: 180_000 }, async (t) => {
  const scriptPath = process.env.TEST_UMAMI_SCRIPT;
  assert.ok(scriptPath, "请将 TEST_UMAMI_SCRIPT 指向下载的官方脚本");
  const script = await readFile(scriptPath, "utf8");
  const origin = await startFixture(t, "test-website-106");
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.route(/^https:\/\/(example\.com|detail\.example\.test)/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "外链测试" }));
  const events = [];
  await context.route(`${origin}/analytics/script.js`, (route) => route.fulfill({ contentType: "application/javascript", body: script }));
  await context.route(`${origin}/api/send`, async (route) => {
    events.push(route.request().postDataJSON());
    await route.fulfill({ contentType: "application/json", body: "{}" });
  });
  const page = await context.newPage();
  await page.goto(`${origin}/zh?search=private`, { referer: "https://referrer.example/path?email=private@example.com" });
  await page.waitForFunction(() => Boolean(window.umami));
  await page.waitForTimeout(500);
  assert.equal(events[0].payload.url, `${origin}/zh`);
  assert.equal(events[0].payload.referrer, "https://referrer.example/path");
  const link = page.locator('a[href="https://example.com"]').first();
  await link.click();
  await page.waitForTimeout(500);
  assert.ok(events.some(({ payload }) => payload.name === "project-outbound" && payload.data?.project === "personal-website"));

  await page.goto(`${origin}/zh/projects?search=private`);
  await page.locator('a[href="https://example.com"]').first().click();
  await page.waitForTimeout(500);
  assert.equal(events.filter(({ payload }) => payload.name === "project-outbound" && payload.data?.project === "personal-website").length, 2);

  await page.locator('a[href="/zh/projects/demo-field-notes"]').first().click();
  await page.waitForURL(`${origin}/zh/projects/demo-field-notes`);
  await page.waitForTimeout(2000);
  assert.ok(events.some(({ payload }) => payload.url === `${origin}/zh/projects/demo-field-notes` && !payload.name), JSON.stringify(events));
  assert.ok(events.some(({ payload }) => payload.referrer === "/zh/projects"));
  await page.locator('a[href="https://detail.example.test"]').click();
  await page.waitForTimeout(500);
  assert.ok(events.some(({ payload }) => payload.name === "project-outbound" && payload.data?.project === "demo-field-notes"));
  assert.doesNotMatch(JSON.stringify(events), /private|@example\.com/);

  const admin = await context.newPage();
  const adminRequests = [];
  admin.on("request", (request) => {
    if (request.url().startsWith(`${origin}/api/send`) || request.url().startsWith(`${origin}/analytics/script.js`)) adminRequests.push(request.url());
  });
  await admin.goto(`${origin}/admin`);
  await admin.waitForTimeout(500);
  assert.deepEqual(adminRequests, []);
  assert.equal(await admin.locator('script[src="/analytics/script.js"]').count(), 0);

  for (const [locale, label] of [["zh", "访问分析"], ["en", "Visit analytics"]]) {
    await page.goto(`${origin}/${locale}/privacy`);
    await page.getByRole("heading", { name: label }).waitFor();
  }

  await context.unroute(`${origin}/api/send`);
  await context.route(`${origin}/api/send`, (route) => route.abort());
  const failed = await context.newPage();
  await failed.goto(`${origin}/zh/projects`);
  const popup = failed.waitForEvent("popup");
  await failed.locator('a[href="https://example.com"]').first().click();
  const opened = await popup;
  await opened.waitForURL(/^https:\/\/example\.com/);
  await failed.locator('a[href="/zh/projects/demo-field-notes"]').first().click();
  await failed.waitForURL(`${origin}/zh/projects/demo-field-notes`);

  const noScript = await browser.newContext();
  await noScript.route(`${origin}/analytics/script.js`, (route) => route.abort());
  const unaffected = await noScript.newPage();
  await unaffected.goto(`${origin}/zh/projects`);
  await unaffected.locator('a[href="/zh/projects/demo-field-notes"]').first().click();
  await unaffected.waitForURL(`${origin}/zh/projects/demo-field-notes`);
  await noScript.close();
});

test("未配置站点标识时公开页面和隐私说明不启用统计", { timeout: 180_000 }, async (t) => {
  const origin = await startFixture(t, "");
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests = [];
  page.on("request", (request) => {
    if (request.url().includes("/analytics/script.js") || request.url().includes("/api/send")) requests.push(request.url());
  });
  await page.goto(`${origin}/zh/projects`);
  await page.locator('a[href="/zh/projects/demo-field-notes"]').first().click();
  await page.waitForURL(`${origin}/zh/projects/demo-field-notes`);
  await page.waitForTimeout(500);
  assert.deepEqual(requests, []);
  for (const [locale, label] of [["zh", "访问分析"], ["en", "Visit analytics"]]) {
    await page.goto(`${origin}/${locale}/privacy`);
    await page.getByRole("heading", { name: locale === "zh" ? "隐私说明" : "Privacy notice" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: label }).count(), 0);
  }
});
