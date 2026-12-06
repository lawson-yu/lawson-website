import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium, devices } from "playwright";
import "./register-paths.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const origin = `http://127.0.0.1:${process.env.ADMIN_MOBILE_PORT ?? 3414}`;
const evidence = process.env.ADMIN_MOBILE_EVIDENCE;
const secret = randomUUID();
const ownerEmail = "mobile-owner@example.test";
const container = `lawson-admin-mobile-${randomUUID()}`;
const { getPrisma } = await import("../src/server/db.ts");
const profiles = [
  ["iphone-se-320", { ...devices["iPhone SE"], viewport: { width: 320, height: 568 } }],
  ["pixel-7", devices["Pixel 7"]],
];
let server;
let serverOutput = "";
let prisma;
let browser;
let startedDatabase = false;
let ownerCookie;
let visitorCookie;

function run(command, args, env = process.env) {
  return execFileSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 45_000 }).trim();
}

async function session(email) {
  const token = randomUUID();
  await prisma.user.create({ data: {
    id: randomUUID(), name: "移动端测试账号", email, emailVerified: true,
    sessions: { create: { id: randomUUID(), token, expiresAt: new Date(Date.now() + 3_600_000) } },
  } });
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return { name: "better-auth.session_token", value: encodeURIComponent(`${token}.${signature}`), url: origin, httpOnly: true };
}

before(async () => {
  if (evidence) await mkdir(evidence, { recursive: true });
  run("docker", ["run", "--rm", "-d", "--name", container, "-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=test", "-e", "POSTGRES_PASSWORD=test", "-e", "POSTGRES_DB=test", "postgres:18-alpine"]);
  startedDatabase = true;
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    ready = run("docker", ["exec", container, "sh", "-c", "pg_isready -h 127.0.0.1 -U test || true"]).includes("accepting connections");
    if (!ready) await delay(250);
  }
  assert.ok(ready, "隔离 PostgreSQL 启动超时");
  const address = run("docker", ["port", container, "5432/tcp"]);
  const databaseUrl = `postgresql://test:test@${address}/test`;
  const env = {
    ...process.env, DATABASE_URL: databaseUrl, BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: "test-google-client-id", GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    ADMIN_EMAILS: ownerEmail, NEXT_TELEMETRY_DISABLED: "1", MEDIA_DRIVER: "local",
  };
  run("node", ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", "prisma7.config.ts"], env);
  process.env.DATABASE_URL = databaseUrl;
  prisma = getPrisma();
  ownerCookie = await session(ownerEmail);
  visitorCookie = await session("mobile-visitor@example.test");
  await prisma.tag.create({ data: { name: "移动端测试" } });
  server = spawn("node", ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", new URL(origin).port], {
    cwd: root, env, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { serverOutput += chunk; });
  for (let attempt = 0; attempt < 200 && server.exitCode === null; attempt++) {
    if (serverOutput.includes("Ready in")) break;
    await delay(250);
  }
  assert.match(serverOutput, /Ready in/, "后台测试服务器启动失败");
  // 关闭开发工具浮标，避免覆盖 320px 视口中的表单按钮。
  await fetch(`${origin}/__nextjs_disable_dev_indicator`, { method: "POST" });
  browser = await chromium.launch();
  console.log(`Chromium ${browser.version()}，${profiles.map(([name, options]) => `${name} ${options.viewport.width}×${options.viewport.height}`).join("、")}`);
});

after(async () => {
  try {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill("SIGTERM");
      await Promise.race([once(server, "exit"), delay(3000, undefined, { ref: false })]);
      if (server.exitCode === null) server.kill("SIGKILL");
    }
    await prisma?.$disconnect();
  } finally {
    if (startedDatabase) run("docker", ["stop", container]);
  }
});

async function withPage(profile, callback) {
  const context = await browser.newContext(profile);
  await context.addCookies([ownerCookie]);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await callback(page);
  } finally {
    await context.close();
  }
}

async function snapshot(page, name) {
  if (evidence) await page.screenshot({ path: join(evidence, `${name}.png`), animations: "disabled" });
}

async function withinViewport(page) {
  const width = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth }));
  assert.equal(width.document, width.viewport, "后台页面撑宽了视口");
}

async function select(page, label, option) {
  await page.getByRole("combobox", { name: label, exact: true }).tap();
  await page.getByRole("option", { name: option, exact: true }).tap();
}

async function confirmation(page, action, message, confirm = true) {
  await page.getByRole("button", { name: action, exact: true }).tap();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), message);
  const actionButton = dialog.locator(confirm ? '[data-slot="alert-dialog-action"]' : '[data-slot="alert-dialog-cancel"]');
  const bounds = await actionButton.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height, "弹窗操作超出视口");
  await actionButton.tap();
  await dialog.waitFor({ state: "hidden" });
}

async function publicStatus(path, expected) {
  const response = await fetch(`${origin}${path}`, { redirect: "manual" });
  assert.equal(response.status, expected);
  return response.text();
}

test("匿名与非站长不能读取后台入口及新建页面", { timeout: 90_000 }, async () => {
  for (const path of ["/admin", "/admin/articles/new", "/admin/projects/new"]) {
    const anonymous = await fetch(`${origin}${path}`, { redirect: "manual" });
    assert.equal(anonymous.status, 307);
    assert.equal(anonymous.headers.get("location"), "/zh?next=%2Fadmin");
    const visitor = await fetch(`${origin}${path}`, { headers: { cookie: `${visitorCookie.name}=${visitorCookie.value}` }, redirect: "manual" });
    assert.equal(visitor.status, 404);
  }
  const page = await browser.newPage(profiles[0][1]);
  try {
    await page.goto(`${origin}/admin`);
    await page.waitForURL((url) => url.pathname === "/zh" && url.searchParams.get("next") === "/admin");
    await snapshot(page, "iphone-se-320-anonymous-redirect");
  } finally {
    await page.close();
  }
});

test("桌面切换路由后保留侧栏展开和折叠状态", { timeout: 90_000 }, () => withPage({ viewport: { width: 1440, height: 900 } }, async (page) => {
  await page.goto(`${origin}/admin`);
  const navigation = page.getByRole("navigation", { name: "后台导航" });
  const sidebar = page.locator('[data-slot="sidebar"][data-state]');
  await sidebar.and(page.locator('[data-state="expanded"]')).waitFor();
  await navigation.getByRole("link", { name: "文章管理" }).click();
  await page.getByRole("heading", { name: "文章管理" }).waitFor();
  assert.equal(await sidebar.getAttribute("data-state"), "expanded");
  await page.getByRole("button", { name: "切换侧栏" }).click();
  await sidebar.and(page.locator('[data-state="collapsed"]')).waitFor();
  await navigation.getByRole("link", { name: "作品管理" }).click();
  await page.getByRole("heading", { name: "作品管理" }).waitFor();
  assert.equal(await sidebar.getAttribute("data-state"), "collapsed");
}));

for (const [name, profile] of profiles) {
  test(`${name} 侧栏触摸导航、手动关闭与返回`, { timeout: 90_000 }, () => withPage(profile, async (page) => {
    await page.goto(`${origin}/admin`);
    await page.getByRole("heading", { name: "首页设置" }).waitFor();
    await withinViewport(page);
    const toggle = page.getByRole("button", { name: "切换侧栏" });
    const drawer = page.getByRole("dialog");
    for (const [label, path] of [["文章管理", "articles"], ["作品管理", "projects"]]) {
      await toggle.tap();
      await drawer.waitFor();
      await snapshot(page, `${name}-navigation`);
      await drawer.getByRole("link", { name: label }).tap();
      await page.waitForURL(`${origin}/admin/${path}`);
      try {
        await drawer.waitFor({ state: "hidden", timeout: 3000 });
      } catch (error) {
        await snapshot(page, `${name}-drawer-after-navigation`);
        throw error;
      }
      await page.getByRole("heading", { name: label }).waitFor();
      await withinViewport(page);
    }
    await snapshot(page, `${name}-projects-after-navigation`);
    await toggle.tap();
    await drawer.waitFor();
    await page.touchscreen.tap(profile.viewport.width - 8, profile.viewport.height / 2);
    await drawer.waitFor({ state: "hidden" });
    assert.equal(page.url(), `${origin}/admin/projects`);

    await toggle.tap();
    await drawer.waitFor();
    await page.goBack();
    await page.waitForURL(`${origin}/admin/articles`);
    await drawer.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: "文章管理" }).waitFor();
    await toggle.tap();
    await drawer.getByRole("link", { name: "文章管理" }).and(page.locator('[aria-current="page"]')).waitFor();
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
  }));

  test(`${name} 文章草稿、校验、发布、更新与撤下`, { timeout: 90_000 }, () => withPage(profile, async (page) => {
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
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await publicStatus(path, 404);
    await withinViewport(page);
    await slugField.fill(slug);
    await confirmation(page, "发布文章", new RegExp(slug));
    const validation = page.getByRole("alert").filter({ hasText: "请先补齐" });
    await validation.waitFor();
    assert.match(await validation.textContent(), /摘要.*正文语言.*正文 Markdown/s);
    assert.equal(await titleField.inputValue(), title);
    await validation.scrollIntoViewIfNeeded();
    await snapshot(page, `${name}-article-validation`);
    await articleForm.getByLabel("摘要").fill("移动端回归摘要");
    await page.getByRole("checkbox", { name: "移动端测试" }).tap();
    await articleForm.getByRole("combobox", { name: /^正文语言/ }).tap();
    await page.getByRole("option", { name: "简体中文", exact: true }).tap();
    await articleForm.getByLabel("正文 Markdown", { exact: true }).fill("## 移动端正文");
    await confirmation(page, "发布文章", new RegExp(slug), false);
    await publicStatus(path, 404);
    await confirmation(page, "发布文章", new RegExp(slug));
    await page.getByRole("button", { name: "保存并立即公开" }).waitFor();
    assert.match(await publicStatus(path, 200), /移动端正文/);
    assert.equal(await slugField.getAttribute("readonly"), "");
    await articleForm.getByLabel("正文 Markdown", { exact: true }).fill("## 更新后的移动端正文");
    await confirmation(page, "保存并立即公开", /立即更新/);
    await page.getByRole("status").filter({ hasText: "文章已保存" }).waitFor();
    assert.match(await publicStatus(path, 200), /更新后的移动端正文/);
    await confirmation(page, "撤下文章", /撤下/);
    await page.getByRole("button", { name: "重新发布" }).waitFor();
    await publicStatus(path, 404);
    await confirmation(page, "重新发布", /重新发布/);
    await page.getByRole("button", { name: "保存并立即公开" }).waitFor();
    assert.match(await publicStatus(path, 200), /更新后的移动端正文/);
  }));

  test(`${name} 作品草稿、校验、发布、更新与撤下`, { timeout: 90_000 }, () => withPage(profile, async (page) => {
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
    await publicStatus(path, 404);
    await withinViewport(page);
    await confirmation(page, "确认地址并发布", new RegExp(slug));
    const publicationError = page.getByRole("status").filter({ hasText: "发布前请补齐" });
    await publicationError.waitFor();
    assert.match(await publicationError.textContent(), /简介.*类型.*项目正文.*正文语言/);
    await description.fill("移动端作品简介");
    await select(page, "类型", "开发工具");
    await page.getByRole("textbox", { name: "项目正文（Markdown）" }).fill("## 移动项目正文");
    await select(page, "正文语言", "简体中文");
    await page.getByRole("button", { name: "保存草稿" }).tap();
    await page.getByRole("status").filter({ hasText: "作品草稿已保存" }).waitFor();
    await confirmation(page, "确认地址并发布", new RegExp(slug), false);
    await publicStatus(path, 404);
    await confirmation(page, "确认地址并发布", new RegExp(slug));
    const update = "保存并更新公开内容";
    await page.getByRole("button", { name: update }).waitFor();
    assert.match(await publicStatus(path, 200), /移动项目正文/);
    assert.equal(await page.getByRole("textbox", { name: /作品地址（slug）/ }).getAttribute("readonly"), "");
    await nameField.fill(`${title} 已修改`);
    await select(page, "类型", "开源项目");
    await description.fill("");
    await confirmation(page, update, /立即更新公开作品/);
    const updateError = page.getByRole("status").filter({ hasText: "更新公开作品前请补齐：简介" });
    await updateError.waitFor();
    await snapshot(page, `${name}-project-validation`);
    await nameField.scrollIntoViewIfNeeded();
    await snapshot(page, `${name}-project-title-after-validation`);
    assert.equal(await nameField.inputValue(), `${title} 已修改`, "作品更新校验失败后丢失已输入的标题");
    assert.equal(await description.inputValue(), "");
    assert.match(await page.getByRole("combobox", { name: "类型", exact: true }).textContent(), /开源项目/);
    assert.doesNotMatch(await publicStatus(path, 200), /已修改/);
    await description.fill("移动端作品简介已修正");
    await confirmation(page, update, /立即更新公开作品/);
    await page.getByRole("status").filter({ hasText: "作品草稿已保存" }).waitFor();
    const updatedProject = await publicStatus(path, 200);
    assert.match(updatedProject, /移动端作品简介已修正/);
    assert.match(updatedProject, /已修改/);
    await confirmation(page, "撤下作品", /撤下/);
    await page.getByRole("button", { name: "重新发布" }).waitFor();
    await publicStatus(path, 404);
    await confirmation(page, "重新发布", /重新发布/);
    await page.getByRole("button", { name: update }).waitFor();
    assert.match(await publicStatus(path, 200), /移动端作品简介已修正/);
  }));
}
