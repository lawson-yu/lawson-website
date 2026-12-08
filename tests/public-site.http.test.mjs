import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { after, before, test as nodeTest } from "node:test";
import { chromium } from "playwright";
import "./register-paths.mjs";
import { copyIsolatedNextProject, ISOLATED_NEXT_ENV, PRISMA_BIN, writeIsolatedNextTsconfig } from "./isolated-next-project.mjs";
import { publicCloudTestNames } from "./public-http-suites.mjs";

const publicSuite = process.env.TEST_PUBLIC_CLOUD_SUITE === "1"
  ? "cloud"
  : process.env.TEST_PUBLIC_SITE_SUITE === "1" ? "site" : null;
const smokeOnly = process.env.TEST_PUBLIC_SITE_SMOKE === "1";

function test(name, options, callback) {
  const { smoke, ...testOptions } = typeof options === "function" ? {} : options;
  const isCloudTest = publicCloudTestNames.has(name);
  if (smokeOnly ? !smoke : (
    (publicSuite === "cloud" && !isCloudTest) || (publicSuite === "site" && isCloudTest)
  )) return;
  return nodeTest(name, testOptions, callback ?? options);
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
let projectDirectory;
const { getPrisma } = await import("../src/server/db.ts");
let server;
let origin;
let serverOutput = "";
let browser;
let testDirectory;
let composeFile;
let envFile;
let composeArgs;
let testEnvironment;
let databaseUrl;
let prisma;
const originalDatabaseUrl = process.env.DATABASE_URL;
const ownerEmail = "owner@example.test";
const authSecret = "lawson-site-settings-http-test-secret-32-bytes";

async function reservePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: root,
    env: testEnvironment,
    encoding: "utf8",
    timeout: 60_000,
    ...options,
  });
}

async function prepareDatabase() {
  testDirectory = mkdtempSync(join(tmpdir(), "lawson-site-http-test-"));
  projectDirectory = join(testDirectory, "app");
  copyIsolatedNextProject(root, projectDirectory);
  writeIsolatedNextTsconfig(root, projectDirectory);
  composeFile = join(testDirectory, "compose.yaml");
  envFile = join(testDirectory, ".env.test");
  const project = `lawson-http-${randomUUID().slice(0, 8)}`;
  testEnvironment = {
    ...process.env,
    ...ISOLATED_NEXT_ENV,
    COMPOSE_PROJECT_NAME: project,
    COMPOSE_FILE: composeFile,
    ENV_FILE: envFile,
  };
  composeArgs = ["compose", "-p", project, "-f", composeFile, "--env-file", envFile];
  writeFileSync(envFile, "");
  const postgresPort = await reservePort();
  writeFileSync(composeFile, `services:
  postgres:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: test
    ports:
      - "127.0.0.1:${postgresPort}:5432"
    healthcheck:
      test: [CMD-SHELL, "pg_isready -U test -d test"]
      interval: 1s
      timeout: 1s
      retries: 20
`);
  run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"]);
  const address = run("docker", [...composeArgs, "port", "postgres", "5432"]).trim();
  databaseUrl = `postgresql://test:test@${address}/test`;
  testEnvironment.DATABASE_URL = databaseUrl;
  process.env.DATABASE_URL = databaseUrl;
  run(PRISMA_BIN(root), ["migrate", "deploy"]);
  prisma = getPrisma();
  if (publicSuite === "cloud" || smokeOnly) {
    await prisma.siteSetting.upsert({
      where: { id: 1 },
      create: { id: 1, contactUrl: "mailto:hello@example.test" },
      update: { contactUrl: "mailto:hello@example.test" },
    });
  }
  await prisma.project.create({
    data: {
      id: "http-internal",
      slug: "http-internal",
      name: "测试内链作品",
      description: "展示 Markdown 项目详情。",
      type: "实验作品",
      body: "## 项目背景\n\n这是通过 HTTP 验证的项目正文。\n\n访问 [示例入口](https://trace.example)。",
      contentLanguage: "zh",
      cardTarget: "INTERNAL",
      status: "PUBLISHED",
      url: "https://trace.example",
      firstPublishedAt: new Date("2024-09-08T00:00:00Z"),
      createdAt: new Date("2024-09-08T00:00:00Z"),
      updatedAt: new Date("2024-09-08T00:00:00Z"),
    },
  });
  await prisma.project.create({
    data: {
      id: "http-withdrawn",
      slug: "http-withdrawn",
      name: "已撤下作品",
      description: "不应公开。",
      type: "实验作品",
      body: "## 草稿",
      contentLanguage: "zh",
      cardTarget: "INTERNAL",
      status: "WITHDRAWN",
      firstPublishedAt: new Date("2024-09-09T00:00:00Z"),
      createdAt: new Date("2024-09-09T00:00:00Z"),
      updatedAt: new Date("2024-09-09T00:00:00Z"),
    },
  });
  await prisma.project.createMany({
    data: [
      {
        slug: "personal-website",
        name: "个人网站",
        description: "用于验证公开作品的外链去向。",
        cardTarget: "EXTERNAL",
        url: "https://example.com",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2024-09-10T00:00:00Z"),
      },
      {
        slug: "open-source-tool",
        name: "开源工具",
        description: "用于验证公开作品的发布时间排序。",
        cardTarget: "EXTERNAL",
        url: "https://github.com/example",
        status: "PUBLISHED",
        firstPublishedAt: new Date("2024-09-09T00:00:00Z"),
      },
      {
        slug: "side-project",
        name: "实验性小项目",
        description: "用于验证后台对作品草稿的访问限制。",
        cardTarget: "INTERNAL",
        status: "DRAFT",
      },
      { id: "http-project-invalid-external", slug: "http-project-invalid-external", name: "无效外链作品", description: "不应链接。", cardTarget: "EXTERNAL", url: "http:ego-missing-route", status: "PUBLISHED", firstPublishedAt: new Date("2025-01-04T00:00:00Z"), featuredRank: null },
      { id: "http-project-no-date", slug: "http-project-no-date", name: "缺发布时间外链", description: "不应公开。", cardTarget: "EXTERNAL", url: "https://missing-date.example", status: "PUBLISHED", featuredRank: 2 },
      { id: "http-project-empty-slug", slug: "", name: "空地址站内作品", description: "不应链接。", body: "正文", contentLanguage: "zh", cardTarget: "INTERNAL", status: "PUBLISHED", firstPublishedAt: new Date("2025-01-02T00:00:00Z"), featuredRank: 3 },
      { id: "http-project-invalid-slug", slug: "ego/invalid", name: "非法 slug 站内作品", description: "不应链接。", body: "正文", contentLanguage: "zh", cardTarget: "INTERNAL", status: "PUBLISHED", firstPublishedAt: new Date("2025-01-01T12:00:00Z"), featuredRank: null },
      { id: "http-project-featured-valid", slug: "http-project-featured-valid", name: "精选有效外链作品", description: "应显示。", cardTarget: "EXTERNAL", url: "https://ego-valid.example/path", status: "PUBLISHED", firstPublishedAt: new Date("2025-01-01T00:00:00Z"), featuredRank: null },
    ],
  });
  await prisma.article.create({
    data: {
      id: "http-article-empty-slug",
      slug: "",
      title: "空地址历史文章",
      excerpt: "不得生成公开入口。",
      bodyLanguage: "zh",
      body: "旧文章正文",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-22T00:00:00.000Z"),
      tags: { create: [{ id: "http-tag-empty-slug", name: "空地址标签" }] },
    },
  });
  await prisma.article.create({
    data: {
      id: "http-article-invalid-slug",
      slug: "ego/invalid",
      title: "历史非法 slug 文章",
      excerpt: "不得生成公开入口。",
      bodyLanguage: "zh",
      body: "历史文章正文",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-21T12:00:00.000Z"),
      featuredRank: 1,
      tags: { create: [{ id: "http-tag-invalid-slug", name: "非法 slug 标签" }] },
    },
  });
  await prisma.article.create({
    data: {
      id: "http-article-ai",
      slug: "http-article-ai",
      title: "AI 技术文章",
      excerpt: "带有 AI 标签的公开文章。",
      bodyLanguage: "zh",
      body: "## AI 实践\n\n这篇文章用于验证标签入口。",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-21T00:00:00.000Z"),
      tags: { create: [{ id: "http-tag-ai", name: "AI" }] },
    },
  });
  await prisma.article.create({
    data: {
      id: "http-article-writing",
      slug: "http-article-writing",
      title: "未筛选的写作文章",
      excerpt: "这篇文章没有 AI 标签。",
      bodyLanguage: "zh",
      body: "## 写作\n\n用于检验标签筛选。",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-20T00:00:00.000Z"),
    },
  });
  for (const [id, title, firstPublishedAt] of [
    ["http-article-new", "较新的文章", "2026-11-19T00:00:00.000Z"],
    ["http-article-tie-a", "同日文章 A", "2026-11-18T00:00:00.000Z"],
    ["http-article-tie-b", "同日文章 B", "2026-11-18T00:00:00.000Z"],
    ["http-article-old-a", "较早文章 A", "2026-11-17T00:00:00.000Z"],
    ["http-article-old-b", "较早文章 B", "2026-11-16T00:00:00.000Z"],
    ["http-article-old-c", "较早文章 C", "2026-11-15T00:00:00.000Z"],
  ]) {
    await prisma.article.create({
      data: {
        id,
        slug: id,
        title,
        excerpt: "连续浏览验收文章。",
        bodyLanguage: "zh",
        body: "## 正文\n\n隔离验收数据。",
        status: "PUBLISHED",
        firstPublishedAt: new Date(firstPublishedAt),
      },
    });
  }
}

async function startServer(authenticated = false) {
  const port = await reservePort();
  origin = `http://127.0.0.1:${port}`;
  serverOutput = "";
  server = spawn(
    process.execPath,
    [join(root, "node_modules", "next", "dist", "bin", "next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: projectDirectory,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...ISOLATED_NEXT_ENV,
        DATABASE_URL: databaseUrl,
        BETTER_AUTH_URL: authenticated ? origin : "",
        BETTER_AUTH_SECRET: authenticated ? authSecret : "",
        GOOGLE_CLIENT_ID: authenticated ? "test-google-client" : "",
        GOOGLE_CLIENT_SECRET: authenticated ? "test-google-secret" : "",
        ADMIN_EMAILS: authenticated ? ownerEmail : "",
      },
    },
  );
  server.stdout.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  server.stderr.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Next.js 提前退出：\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${origin}/zh`);
      if (response.status === 200) {
        browser ??= await chromium.launch({
          args: ["--enable-webgl", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
        });
        return;
      }
    } catch {
      await delay(250);
    }
  }
  throw new Error(`Next.js 启动超时：\n${serverOutput}`);
}

function signalServerGroup(signal) {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function stopServer() {
  if (!server) return;
  if (server.exitCode !== null) {
    signalServerGroup("SIGKILL");
    server = undefined;
    return;
  }
  const exit = once(server, "exit");
  signalServerGroup("SIGTERM");
  await Promise.race([exit, delay(5_000)]);
  signalServerGroup("SIGKILL");
  if (server.exitCode === null) await exit;
  server = undefined;
}

before(async () => {
  await prepareDatabase();
  await startServer();
}, { timeout: 125_000 });

after(async () => {
  await browser?.close();
  await stopServer();
  await prisma?.$disconnect();
  if (composeArgs) {
    try {
      run("docker", [...composeArgs, "down", "-v"]);
    } finally {
      rmSync(testDirectory, { recursive: true, force: true });
    }
  }
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

async function renderHtmlWhenVisible(path, text) {
  const page = await browser.newPage();
  try {
    const response = await page.goto(`${origin}${path}`);
    await page.getByText(text, { exact: true }).first().waitFor({ state: "visible", timeout: 20_000 });
    return { response, html: await page.content() };
  } finally {
    await page.close();
  }
}

function sessionCookie(token) {
  const signature = createHmac("sha256", authSecret).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function getActionForm(html) {
  const form = html.match(
    /<form\b[^>]*class="admin-settings-form"[^>]*>[\s\S]*?<\/form>/,
  )?.[0];
  assert.ok(form, "后台应显示首页设置表单");
  const actionFields = [];
  for (const [input] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = input.match(/\bname="([^"]+)"/)?.[1];
    if (!name?.startsWith("$ACTION_")) continue;
    const value = (input.match(/\bvalue="([^"]*)"/)?.[1] ?? "")
      .replaceAll("&quot;", '"')
      .replaceAll("&#x27;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
    actionFields.push([name, value]);
  }
  assert.ok(actionFields.length > 0, "Server Action 表单应带有请求标记");

  return (values) => {
    const formData = new FormData();
    for (const [name, value] of actionFields) formData.append(name, value);
    formData.set("heroIntroduction", values.heroIntroduction);
    formData.set("heroIntroductionEn", values.heroIntroductionEn ?? values.heroIntroduction);
    formData.set("contactUrl", values.contactUrl);
    formData.set("socialLinks", JSON.stringify(values.socialLinks));
    return formData;
  };
}

async function postSettings(values, cookie) {
  return fetch(`${origin}/admin`, {
    method: "POST",
    headers: {
      ...(cookie ? { cookie } : {}),
      origin,
      referer: `${origin}/admin`,
    },
    body: values,
    redirect: "manual",
  });
}

function getProjectForm(html, predicate) {
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((match) => match[0]);
  const form = forms.find(predicate);
  assert.ok(form, "页面上应找到目标作品表单");
  return [...form.matchAll(/<input\b[^>]*>/g)]
    .map(([input]) => {
      const attributes = Object.fromEntries(
        [...input.matchAll(/\b(name|value|type)="([^"]*)"/g)].map(([, key, value]) => [key, value]),
      );
      return attributes;
    })
    .filter((input) => input.type === "hidden" && input.name)
    .map(({ name, value = "" }) => [
      name,
      value.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&"),
    ]);
}

async function navigateToHome(context, path, contentReady, previousPage, waitForCharacter = true) {
  await previousPage?.close();
  const page = await context.newPage();
  await page.goto(`${origin}${path}`, { waitUntil: "commit" });
  if (waitForCharacter) {
    await page.waitForFunction(
      () => document.querySelectorAll("[data-home-content-slot]").length === 1 &&
        document.querySelector(".home-hero__character")?.getAttribute("data-character-stage") === "rendered",
      null,
      { timeout: 15_000 },
    );
  }
  if (contentReady) await page.waitForFunction(contentReady, null, { timeout: 15_000 });
  return page;
}

async function preserveCanvasPixels(page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, attributes) {
      return getContext.call(this, type, type === "webgl2" ? { ...attributes, preserveDrawingBuffer: true } : attributes);
    };
  });
}

async function observeWebglEvents(page) {
  await page.addInitScript(() => {
    window.__webglEvents = [];
    for (const name of ["webglcontextcreationerror", "webglcontextlost", "webglcontextrestored"]) {
      document.addEventListener(name, (event) => window.__webglEvents.push({ name, status: event.statusMessage }), true);
    }
  });
}

async function webglDiagnostics(page) {
  return page.evaluate(() => ({
    stage: document.querySelector(".home-hero__character")?.getAttribute("data-character-stage"),
    visibility: document.visibilityState,
    canvases: [...document.querySelectorAll(".home-character__canvas canvas")].map((canvas) => {
      const gl = canvas.getContext("webgl2");
      return { visible: canvas.checkVisibility(), lost: gl?.isContextLost() ?? null, attributes: gl?.getContextAttributes() ?? null };
    }),
    events: window.__webglEvents ?? [],
  }));
}

async function readCanvasPixels(canvas) {
  const base64 = await canvas.evaluate((element) => {
    const gl = element.getContext("webgl2");
    if (!gl?.getContextAttributes()?.preserveDrawingBuffer) throw new Error("WebGL2 点云画布不可保留绘制缓冲");
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let binary = "";
    for (let index = 0; index < pixels.length; index += 0x8000) {
      binary += String.fromCharCode(...pixels.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  });
  return Buffer.from(base64, "base64");
}

function countChangedPixels(first, second) {
  assert.equal(first.length, second.length, "点云像素尺寸应保持一致");
  let changed = 0;
  for (let index = 0; index < first.length; index += 4) {
    if (Math.abs(first[index] - second[index]) +
        Math.abs(first[index + 1] - second[index + 1]) +
        Math.abs(first[index + 2] - second[index + 2]) > 60) changed++;
  }
  return changed * 64;
}

async function submitProjectAction(path, hiddenFields, values, cookie) {
  const formData = new FormData();
  for (const [name, value] of hiddenFields) formData.set(name, value);
  for (const [name, value] of Object.entries(values)) formData.set(name, value);
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { ...(cookie ? { cookie } : {}), origin, referer: `${origin}${path}` },
    body: formData,
    redirect: "manual",
  });
}

async function expectConfirmation(page, button, expectedMessage) {
  await button.click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  assert.match(await dialog.innerText(), new RegExp(expectedMessage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await dialog.getByRole("button", { name: "取消" }).click();
}

test("根路径固定 301 到简体中文首页", async () => {
  const response = await fetch(`${origin}/`, {
    redirect: "manual",
    headers: { "accept-language": "en-US,en;q=0.9" },
  });

  assert.equal(response.status, 301);
  assert.equal(new URL(response.headers.get("location"), origin).pathname, "/zh");
});

test("从作品列表与详情返回首页时作品入口保持同行", { timeout: 90_000 }, async () => {
  const projectRanks = await prisma.project.findMany({ where: { featuredRank: { not: null } }, select: { id: true, featuredRank: true } });
  let context;

  try {
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    await prisma.project.update({ where: { id: "http-internal" }, data: { featuredRank: 1 } });
    await prisma.project.update({ where: { id: "http-project-featured-valid" }, data: { featuredRank: 2 } });
    await stopServer();
    await startServer(false);
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    const menuButton = page.locator('header.public-chrome:visible button[aria-haspopup="dialog"]');

    async function navigateFromMenu(index, pathname) {
      await menuButton.click();
      await page.locator(".public-menu:visible").waitFor({ state: "visible" });
      await page.locator(".public-menu:visible .public-menu__links a").nth(index).click();
      await page.waitForURL((url) => url.pathname === pathname);
    }

    async function assertProjectLinks(locale) {
      const expectedHref = `/${locale}/projects/http-internal`;
      const snapshot = await page.waitForFunction((internalHref) => {
        const links = [...document.querySelectorAll("#featured-projects .project-showcase__open")]
          .filter((element) => element.checkVisibility());
        const rows = [];
        for (const link of links) {
          const label = [...link.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
          const arrow = link.querySelector("svg");
          if (!label || !arrow) return false;
          const range = document.createRange();
          range.selectNodeContents(label);
          const labelRect = range.getBoundingClientRect();
          const arrowRect = arrow.getBoundingClientRect();
          const { display, flexDirection } = getComputedStyle(link);
          if (!display || !labelRect.height || !arrowRect.height) return false;
          rows.push({
            href: link.getAttribute("href"),
            target: link.getAttribute("target"),
            rel: link.getAttribute("rel"),
            display,
            direction: flexDirection,
            labelCenterY: labelRect.top + labelRect.height / 2,
            arrowCenterY: arrowRect.top + arrowRect.height / 2,
          });
        }
        return rows.some(({ href }) => href === internalHref) &&
          rows.some(({ href }) => href.startsWith("https://")) && rows;
      }, expectedHref);
      const layouts = await snapshot.jsonValue();
      await snapshot.dispose();
      for (const layout of layouts) {
        if (layout.href.startsWith("https://")) {
          assert.equal(layout.target, "_blank");
          assert.equal(layout.rel, "noopener noreferrer");
        }
        assert.equal(layout.display, "inline-flex", JSON.stringify(layout));
        assert.equal(layout.direction, "row", JSON.stringify(layout));
        assert.ok(Math.abs(layout.labelCenterY - layout.arrowCenterY) < 4, JSON.stringify(layout));
      }
    }

    await page.goto(`${origin}/zh`);
    await assertProjectLinks("zh");

    await page.goto(`${origin}/zh/projects`);
    await page.locator(".works-grid:visible").waitFor();
    await navigateFromMenu(0, "/zh");
    await assertProjectLinks("zh");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/en/projects/http-internal`);
    await page.locator(".content-reading__back:visible").waitFor();
    await navigateFromMenu(0, "/en");
    await assertProjectLinks("en");
  } finally {
    await context?.close();
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    for (const { id, featuredRank } of projectRanks) {
      await prisma.project.update({ where: { id }, data: { featuredRank } });
    }
    await stopServer();
    await startServer(false);
  }
});

test("访客可从列表或详情标签进入该主题，并清除失效标签", async () => {
  for (const locale of ["zh", "en"]) {
    const listResponse = await fetch(`${origin}/${locale}/articles`);
    const list = await listResponse.text();
    assert.equal(listResponse.status, 200);
    assert.match(list, /AI 技术文章/);
    assert.match(list, /未筛选的写作文章/);
    assert.match(list, /src="\/images\/prototype\/article-list\/fragment\.webp"/);

    const filteredResponse = await fetch(`${origin}/${locale}/articles?tag=http-tag-ai`);
    const filtered = await filteredResponse.text();
    assert.equal(filteredResponse.status, 200);
    assert.match(filtered, /AI 技术文章/);
    assert.doesNotMatch(filtered, /未筛选的写作文章/);
    assert.match(filtered, new RegExp(`href="/${locale}/articles\\?tag=http-tag-ai"`));

    const detailResponse = await fetch(`${origin}/${locale}/articles/http-article-ai`);
    const detail = await detailResponse.text();
    assert.equal(detailResponse.status, 200);
    assert.match(detail, new RegExp(`href="/${locale}/articles\\?tag=http-tag-ai"`));

    const invalidResponse = await fetch(`${origin}/${locale}/articles?tag=deleted-tag`);
    const invalid = await invalidResponse.text();
    assert.equal(invalidResponse.status, 200);
    assert.match(invalid, /标签.*失效|selected tag is no longer available/i);
    assert.match(invalid, /AI 技术文章/);
    assert.match(invalid, /未筛选的写作文章/);
  }
});

test("窄屏触摸可提交文章搜索、切换标签并清除筛选", { timeout: 45_000 }, async () => {
  const articleId = "mobile-search-article";
  const tagId = "mobile-search-tag";
  const tagName = "MobileDiagnosticsOption".repeat(4);
  await prisma.article.create({
    data: {
      id: articleId,
      slug: articleId,
      title: "窄屏检索实操",
      excerpt: "用于验证文章搜索。",
      bodyLanguage: "zh",
      body: "正文含连续词组查找。[可见参考](https://example.test/hidden-target)\n\n```\nSCROLL_CASE_TOKEN\n```",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-13T00:00:00.000Z"),
      tags: { create: { id: tagId, name: tagName } },
    },
  });
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const form = page.getByRole("search");
  const search = form.getByRole("searchbox");
  const filters = page.locator(".articles-index__filters");
  const title = page.locator(".article-list-card__title:visible").filter({ hasText: /^窄屏检索实操$/ });

  async function submit(query) {
    await search.tap();
    await search.fill(query);
    await form.getByRole("button").tap();
    await page.waitForURL((url) => url.searchParams.get("q") === query);
  }

  try {
    // 直接写入的测试数据需要独立的服务缓存。
    await stopServer();
    await startServer();
    await page.goto(`${origin}/zh/articles`);
    const tagFilter = filters.getByRole("link", { name: tagName });
    const dimensions = await tagFilter.evaluate((element) => ({
      tagRight: element.getBoundingClientRect().right,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
    }));
    assert.ok(dimensions.tagRight <= dimensions.viewportWidth && dimensions.pageWidth <= dimensions.viewportWidth,
      `标签名称应在窄屏内完整可读。${JSON.stringify(dimensions)}`);
    await submit("词组查找");
    await title.waitFor();
    await filters.getByRole("link", { name: "AI", exact: true }).tap();
    await page.getByText("没有找到匹配的文章。", { exact: false }).waitFor();
    assert.equal(await search.inputValue(), "词组查找");
    await tagFilter.tap();
    await title.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);
    await submit("scroll_case_token");
    await title.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);

    await page.getByRole("button", { name: "EN", exact: true }).tap();
    await page.waitForURL((url) => url.pathname === "/en/articles");
    assert.equal(await search.inputValue(), "scroll_case_token");
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);
    await submit("可见参考");
    await title.tap();
    await page.locator(".article-reading__tags").getByRole("link", { name: tagName }).tap();
    await page.waitForURL((url) => url.pathname === "/en/articles" && url.search === `?tag=${tagId}`);
    assert.equal(await search.inputValue(), "");

    await title.tap();
    await page.locator(".article-reading__tags").getByRole("link", { name: tagName }).tap();
    await page.waitForURL((url) => url.pathname === "/en/articles" && url.search === `?tag=${tagId}`);
    await title.waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0, "从文章标签进入应重新浏览该主题的首批结果");

    await page.goto(`${origin}/zh/articles?q=${encodeURIComponent("词组查找")}&tag=deleted-tag&limit=12`);
    await page.getByText("所选标签已失效，已保留当前关键词继续搜索。", { exact: false }).waitFor();
    await title.waitFor();
    assert.equal(await search.inputValue(), "词组查找");
    await form.getByRole("link", { name: "清除筛选" }).tap();
    await page.waitForURL((url) => url.pathname === "/zh/articles" && !url.search);
    assert.equal(await search.inputValue(), "");
  } finally {
    await context.close();
    await prisma.article.delete({ where: { id: articleId } });
    await prisma.tag.delete({ where: { id: tagId } });
    await stopServer();
    await startServer();
  }
});

test("访客可搜索文章，切换界面语言后保留筛选并打开详情", { smoke: true, timeout: 45_000 }, async (t) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(`${origin}/zh/articles?tag=http-tag-ai`);
  await page.getByRole("searchbox", { name: "搜索文章" }).fill("AI 实践");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const filteredArticles = (url, locale) => url.pathname === `/${locale}/articles` &&
    url.searchParams.get("tag") === "http-tag-ai" && url.searchParams.get("q") === "AI 实践";
  await page.waitForURL((url) => filteredArticles(url, "zh"));
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.waitForURL((url) => filteredArticles(url, "en"));
  await page.getByRole("article").getByText("AI 技术文章", { exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/en/articles/http-article-ai");
  await page.getByRole("heading", { name: "AI 实践", exact: true }).waitFor();
});

test("文章列表按发布时间和 ID 排序，并可手动增量加载", { timeout: 30_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  try {
    await page.goto(`${origin}/zh/articles`, { waitUntil: "networkidle" });
    const cards = page.locator(".articles-index__grid > li:visible");
    await cards.first().waitFor({ state: "visible" });
    assert.equal(await cards.count(), 5);
    assert.equal(await page.locator(".articles-index__featured .article-list-card__title:visible").innerText(), "AI 技术文章");
    assert.deepEqual(await page.locator(".article-list-card__title:visible").allTextContents(), [
      "AI 技术文章",
      "未筛选的写作文章",
      "较新的文章",
      "同日文章 B",
      "同日文章 A",
      "较早文章 A",
    ]);

    await page.getByRole("link", { name: "加载更多文章" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll(".articles-index__grid > li")]
      .filter((card) => card.checkVisibility()).length === 7);
    assert.deepEqual((await page.locator(".article-list-card__title:visible").allTextContents()).slice(-2), [
      "较早文章 B",
      "较早文章 C",
    ]);
    assert.equal(await page.getByRole("link", { name: "加载更多文章" }).count(), 0);
  } finally {
    await context.close();
  }
});

test("文章详情可读长文并从筛选结果恢复浏览状态", { timeout: 45_000 }, async () => {
  const articleId = "http-article-old-c";
  const longArticleId = `http-article-long-${randomUUID()}`;
  const tagId = "http-tag-ai";
  const articleIds = [
    "http-article-ai",
    "http-article-writing",
    "http-article-new",
    "http-article-tie-a",
    "http-article-tie-b",
    "http-article-old-a",
    "http-article-old-b",
    articleId,
  ];
  const originalTags = await prisma.article.findMany({
    where: { id: { in: articleIds } },
    select: { id: true, tags: { select: { id: true } } },
  });
  const longTitle = "窄屏上也需要完整换行的文章标题".repeat(3);
  const longBody = [
    "## 第一部分",
    "",
    "### 嵌套章节",
    "",
    "## 第二部分",
    "",
    "- 第一项",
    "- 第二项",
    "",
    "| 名称 | 状态 |",
    "| --- | --- |",
    `| ${"wide-table-cell".repeat(20)} | 完成 |`,
    "",
    "```ts",
    `const longLine = "${"mobile-reading ".repeat(24)}";`,
    "```",
  ].join("\n");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  async function readSearchStyles(targetPage) {
    const result = await targetPage.waitForFunction(() => {
      const form = [...document.querySelectorAll("main.articles-index .articles-index__search")]
        .find((element) => element.checkVisibility());
      const input = form?.querySelector("input");
      const submit = form?.querySelector("button");
      if (!form || !input || !submit) return false;
      const formStyle = getComputedStyle(form);
      if (!formStyle.flexWrap) return false;
      const inputStyle = getComputedStyle(input);
      const submitStyle = getComputedStyle(submit);
      return {
        formFlexWrap: formStyle.flexWrap,
        formBorderBottomWidth: formStyle.borderBottomWidth,
        inputBorderRadius: inputStyle.borderRadius,
        inputBorderWidth: inputStyle.borderWidth,
        submitBackground: submitStyle.backgroundColor,
        submitWidth: submitStyle.width,
      };
    });
    const styles = await result.jsonValue();
    await result.dispose();
    return styles;
  }

  await prisma.article.create({
    data: {
      id: longArticleId,
      slug: longArticleId,
      title: longTitle,
      excerpt: "窄屏长文阅读验收。",
      bodyLanguage: "zh",
      body: longBody,
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-14T00:00:00.000Z"),
    },
  });
  for (const article of originalTags) {
    if (!article.tags.some((tag) => tag.id === tagId)) {
      await prisma.article.update({ where: { id: article.id }, data: { tags: { connect: { id: tagId } } } });
    }
  }

  try {
    await page.goto(`${origin}/zh/articles?q=${encodeURIComponent("文章")}&tag=${tagId}`);
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 6);
    const initialSearchStyles = await readSearchStyles(page);
    assert.equal(initialSearchStyles.formFlexWrap, "nowrap");
    assert.equal(initialSearchStyles.inputBorderRadius, "0px");
    assert.equal(initialSearchStyles.submitBackground, "rgba(0, 0, 0, 0)");
    await page.getByRole("link", { name: "加载更多文章" }).click();
    await page.waitForURL((url) => url.searchParams.get("limit") === "12");
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8);

    const articleLink = page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ });
    await page.waitForFunction(() => {
      const link = [...document.querySelectorAll(".article-list-card__title")]
        .find((element) => element.checkVisibility() && element.textContent.trim() === "较早文章 C");
      if (!link) return false;
      link.scrollIntoView({ behavior: "instant", block: "center" });
      return scrollY > 0;
    });
    assert.ok(await page.evaluate(() => scrollY) > 0, "应从已滚动的文章列表进入");
    await page.evaluate(() => {
      window.__firstReadingPosition = null;
      const measure = () => {
        if (document.querySelector(".content-reading__hero")?.checkVisibility()) {
          window.__firstReadingPosition = scrollY;
        } else requestAnimationFrame(measure);
      };
      requestAnimationFrame(measure);
    });
    await articleLink.press("Enter");
    await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));
    await page.waitForFunction(() => window.__firstReadingPosition !== null);
    assert.equal(await page.evaluate(() => window.__firstReadingPosition), 0);

    const returnUrl = new URL(await page.locator(".content-reading__back").getAttribute("href"), origin);
    assert.equal(returnUrl.pathname, "/zh/articles");
    assert.equal(returnUrl.searchParams.get("q"), "文章");
    assert.equal(returnUrl.searchParams.get("tag"), tagId);
    assert.equal(returnUrl.searchParams.get("limit"), "12");
    assert.equal(returnUrl.hash, "");

    await page.getByRole("button", { name: "EN", exact: true }).click();
    await page.waitForURL((url) => url.pathname === `/en/articles/${articleId}`);
    await page.waitForFunction(() => document.documentElement.lang === "en");
    const englishReturnUrl = new URL(await page.getByRole("link", { name: "Back to articles", exact: true }).getAttribute("href"), origin);
    assert.equal(englishReturnUrl.searchParams.get("q"), "文章");
    assert.equal(englishReturnUrl.searchParams.get("tag"), tagId);
    assert.equal(englishReturnUrl.searchParams.get("limit"), "12");
    await page.getByRole("button", { name: "中", exact: true }).click();
    await page.waitForURL((url) => url.pathname === `/zh/articles/${articleId}`);
    await page.waitForFunction(() => document.documentElement.lang === "zh");

    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
    assert.equal(new URL(page.url()).searchParams.get("q"), "文章");
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);
    await page.waitForFunction(() => document.activeElement?.matches(".article-list-card__title")
      && document.activeElement.textContent.trim() === "较早文章 C", null, { timeout: 5_000 });
    assert.ok(await page.evaluate(() => scrollY) > 0, "浏览器返回后应定位到原条目");
    assert.equal(await page.locator(".article-list-card__title:visible").count(), 8);
    assert.deepEqual(await readSearchStyles(page), initialSearchStyles);

    await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
    await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));
    await page.getByRole("link", { name: "返回文章列表", exact: true }).press("Enter");
    await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
    assert.equal(new URL(page.url()).searchParams.get("q"), "文章");
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);
    await page.waitForFunction(() => document.activeElement?.matches(".article-list-card__title")
      && document.activeElement.textContent.trim() === "较早文章 C", null, { timeout: 5_000 });
    assert.deepEqual(await readSearchStyles(page), initialSearchStyles);

    await page.goto(`${origin}/en/articles?q=${encodeURIComponent("文章")}&tag=${tagId}&limit=12`);
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8);
    const englishSearchStyles = await readSearchStyles(page);
    assert.deepEqual(englishSearchStyles, initialSearchStyles);
    await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
    await page.waitForURL((url) => url.pathname === `/en/articles/${articleId}`);
    await page.getByRole("link", { name: "Back to articles", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/en/articles" && url.searchParams.get("limit") === "12");
    assert.equal(new URL(page.url()).searchParams.get("q"), "文章");
    assert.equal(new URL(page.url()).searchParams.get("tag"), tagId);
    await page.waitForFunction(() => {
      return [...document.querySelectorAll(".article-list-card__title")].some((link) => {
        const rect = link.getBoundingClientRect();
        return link.textContent === "较早文章 C" && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight;
      });
    }, null, { timeout: 5_000 });
    assert.deepEqual(await readSearchStyles(page), englishSearchStyles);

    await page.goto(`${origin}/zh/articles/${longArticleId}`);
    await page.locator(".content-reading__contents").waitFor({ state: "visible" });
    assert.equal(await page.locator(".content-reading__contents a").count(), 3);

    const mobileContext = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const mobilePage = await mobileContext.newPage();
    try {
      await mobilePage.goto(`${origin}/zh/articles?q=${encodeURIComponent("文章")}&tag=${tagId}&limit=12`);
      await mobilePage.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8);
      const narrowSearchStyles = await readSearchStyles(mobilePage);
      assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const mobileArticleLink = mobilePage.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ });
      for (const returnSelector of [null, ".content-reading__back", ".content-reading__end a"]) {
        await mobileArticleLink.tap();
        await mobilePage.waitForURL((url) => url.pathname === `/zh/articles/${articleId}`);
        if (returnSelector) await mobilePage.locator(returnSelector).tap();
        else await mobilePage.goBack();
        await mobilePage.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
        assert.equal(new URL(mobilePage.url()).searchParams.get("q"), "文章");
        assert.equal(new URL(mobilePage.url()).searchParams.get("tag"), tagId);
        await mobilePage.waitForFunction(() => {
          return [...document.querySelectorAll(".article-list-card__title")].some((link) => {
            const rect = link.getBoundingClientRect();
            return link.textContent === "较早文章 C" && rect.height > 0 && rect.top >= 0
              && rect.bottom <= innerHeight && document.activeElement !== link;
          });
        }, null, { timeout: 5_000 });
        assert.equal(await mobilePage.locator(".article-list-card__title:visible").count(), 8);
      }
      assert.deepEqual(await readSearchStyles(mobilePage), narrowSearchStyles);
      assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await mobilePage.goto(`${origin}/zh/articles/${longArticleId}`);
      for (const selector of [".content-reading__back", ".content-reading__end a"]) {
        const destination = new URL(await mobilePage.locator(selector).getAttribute("href"), origin);
        assert.equal(destination.pathname, "/zh/articles");
        assert.equal(destination.search, "");
      }
      const mobileContents = mobilePage.locator(".content-reading__contents-mobile");
      assert.equal(await mobileContents.isVisible(), true);
      assert.equal(await mobileContents.getAttribute("open"), null);
      assert.ok(await mobilePage.locator(".content-reading__opening h1").evaluate((element) => {
        const text = document.createRange();
        text.selectNodeContents(element);
        const lines = [...text.getClientRects()];
        return new Set(lines.map((line) => line.top)).size > 1
          && lines.every((line) => line.left >= 0 && line.right <= innerWidth);
      }), "长标题应完整换行并位于视口内");
      const body = mobilePage.locator(".article-reading__body");
      const typography = await body.evaluate(async (element) => {
        const heading = element.querySelector("h2");
        const fontLoaded = await document.fonts.load('400 18px "Local Inter"', "Lawson");
        return {
          headingFont: getComputedStyle(heading).fontFamily,
          interLoaded: fontLoaded.length > 0,
          listMarker: getComputedStyle(element.querySelector("ul")).listStyleType,
          codeFont: getComputedStyle(element.querySelector("pre code")).fontFamily,
        };
      });
      assert.match(typography.headingFont, /Local Inter/);
      assert.ok(typography.interLoaded);
      assert.equal(typography.listMarker, "disc");
      assert.match(typography.codeFont, /monospace/);
      const wideTable = body.getByRole("table");
      assert.equal(await wideTable.getByRole("columnheader").count(), 2);
      assert.ok(await wideTable.evaluate((element) => {
        const wrapper = element.parentElement;
        return getComputedStyle(wrapper).overflowX === "auto" && wrapper.scrollWidth > wrapper.clientWidth;
      }));
      const codeBlock = body.locator("pre");
      await codeBlock.waitFor({ state: "visible" });
      const codeMetrics = await codeBlock.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        whiteSpace: getComputedStyle(element).whiteSpace,
        overflowX: getComputedStyle(element).overflowX,
        textLength: element.textContent?.length,
      }));
      assert.ok(codeMetrics.scrollWidth > codeMetrics.clientWidth, JSON.stringify(codeMetrics));
      assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await codeBlock.scrollIntoViewIfNeeded();
      const box = await codeBlock.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0);
      const session = await mobileContext.newCDPSession(mobilePage);
      await mobilePage.evaluate(() => {
        const pre = document.querySelector(".article-reading__body pre");
        window.__codeTouchEventCounts = { touchstart: 0, touchmove: 0, touchend: 0 };
        for (const name of Object.keys(window.__codeTouchEventCounts)) {
          pre?.addEventListener(name, () => window.__codeTouchEventCounts[name] += 1, { passive: true });
        }
      });
      const touchY = Math.round(box.y + box.height / 2);
      const touchPoints = (x) => [{ id: 1, x, y: touchY, radiusX: 1, radiusY: 1, force: 1 }];
      // Linux Chromium 下 Input.synthesizeScrollGesture(touch) 不会生成 touchmove，改用真实触摸轨迹。
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: touchPoints(Math.round(box.x + box.width * 0.8)),
      });
      for (const ratio of [0.65, 0.5, 0.35, 0.2]) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: touchPoints(Math.round(box.x + box.width * ratio)),
        });
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await mobilePage.waitForFunction(() => window.__codeTouchEventCounts.touchend > 0, null, { timeout: 15_000 });
      const touchEvents = await mobilePage.evaluate(() => window.__codeTouchEventCounts);
      assert.ok(touchEvents.touchstart > 0, "代码块横向触摸应分发 touchstart");
      assert.ok(touchEvents.touchmove > 0, "代码块横向触摸应分发 touchmove");
      assert.ok(touchEvents.touchend > 0, "代码块横向触摸应分发 touchend");
      await mobilePage.evaluate(() => {
        window.__codeScrollStableFrames = 0;
        window.__lastCodeScrollLeft = document.querySelector(".article-reading__body pre")?.scrollLeft ?? 0;
      });
      await mobilePage.waitForFunction(() => {
        const pre = document.querySelector(".article-reading__body pre");
        if (!pre || pre.scrollLeft <= 0) {
          window.__codeScrollStableFrames = 0;
          window.__lastCodeScrollLeft = pre?.scrollLeft ?? 0;
          return false;
        }
        if (pre.scrollLeft !== window.__lastCodeScrollLeft) {
          window.__codeScrollStableFrames = 0;
          window.__lastCodeScrollLeft = pre.scrollLeft;
          return false;
        }
        window.__codeScrollStableFrames += 1;
        return window.__codeScrollStableFrames >= 2;
      }, null, { timeout: 15_000 });
      assert.ok(await codeBlock.evaluate((element) => element.scrollLeft > 0), "横向触摸应滑动代码块");
      assert.equal(await mobilePage.evaluate(() => scrollX), 0);
      await session.detach();

      await mobileContents.locator("summary").tap();
      const nestedHeading = mobilePage.locator(".article-reading__body h3");
      const headingId = await nestedHeading.getAttribute("id");
      await mobileContents.getByRole("link", { name: "嵌套章节" }).tap();
      assert.equal(await mobilePage.evaluate(() => decodeURIComponent(location.hash.slice(1))), headingId);
      await mobilePage.waitForFunction((id) => {
        const rect = document.getElementById(id)?.getBoundingClientRect();
        return rect && rect.top >= 48 && rect.bottom <= innerHeight;
      }, headingId);
    } finally {
      await mobileContext.close();
    }
  } finally {
    await context.close();
    await prisma.article.delete({ where: { id: longArticleId } });
    for (const { id, tags } of originalTags) {
      await prisma.article.update({ where: { id }, data: { tags: { set: tags.map(({ id: tag }) => ({ id: tag })) } } });
    }
  }
});

test("文章与站内作品目录定位对应标题并保留页脚揭幕", { timeout: 60_000 }, async () => {
  const articleId = `http-reading-article-${randomUUID()}`;
  const projectId = `http-reading-project-${randomUUID()}`;
  const paragraph = "这段正文用于验证目录定位时的阅读位置、重复标题和页脚揭幕边界。".repeat(24);
  const body = [
    "## 开始阅读",
    "",
    "> ## 引用标题",
    "",
    "## API",
    "",
    "## API",
    "",
    "## API-1",
    "",
    "阅读[正文参考资料](https://example.com/reading)。",
    "",
    paragraph,
    "## 重复章节",
    "",
    paragraph,
    "### 重复章节",
    "",
    paragraph,
    "## 中间位置",
    "",
    paragraph,
    "## 正文末尾",
    "",
    "最后一段。",
  ].join("\n");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const cases = [
    { path: `/zh/articles/${articleId}`, toc: ".content-reading__contents" },
    { path: `/zh/projects/${projectId}`, toc: ".content-reading__contents" },
  ];

  await prisma.article.create({
    data: {
      id: articleId,
      slug: articleId,
      title: "目录定位文章",
      excerpt: "验证文章目录定位。",
      bodyLanguage: "zh",
      body,
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-13T00:00:00.000Z"),
    },
  });
  await prisma.project.create({
    data: {
      id: projectId,
      slug: projectId,
      name: "目录定位作品",
      description: "验证站内作品目录定位。",
      type: "实验作品",
      body,
      contentLanguage: "zh",
      cardTarget: "INTERNAL",
      status: "PUBLISHED",
      firstPublishedAt: new Date("2026-11-12T00:00:00.000Z"),
    },
  });

  async function settleScroll() {
    await page.evaluate(() => new Promise((resolve) => {
      let previous = window.scrollY;
      let stableFrames = 0;
      let frames = 0;
      const check = () => {
        const current = window.scrollY;
        stableFrames = Math.abs(current - previous) < 0.5 ? stableFrames + 1 : 0;
        previous = current;
        if (stableFrames >= 6 || frames++ >= 120) resolve(true);
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }));
  }

  async function clickHeading(toc, id) {
    await page.locator(`${toc} a[href="#${encodeURIComponent(id)}"]`).click();
    await page.waitForFunction((headingId) => {
      const heading = document.getElementById(headingId);
      const link = [...document.querySelectorAll(".content-reading__contents a[aria-current='location']")]
        .find((item) => decodeURIComponent(new URL(item.href).hash.slice(1)) === headingId);
      return heading?.hasAttribute("data-reading-current") && link;
    }, id);
    await page.waitForFunction((headingId) => {
      const heading = document.getElementById(headingId);
      const rect = heading?.getBoundingClientRect();
      return rect && rect.top >= 100 && rect.bottom <= innerHeight - 40;
    }, id);
    await settleScroll();
  }

  try {
    const endLinkStyles = [];
    for (const { path, toc } of cases) {
      await page.goto(`${origin}${path}`);
      await page.locator(toc).waitFor({ state: "visible" });
      await page.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });
      if (path === `/zh/articles/${articleId}`) {
        const bodyLink = page.locator(".article-reading__body .typeset")
          .getByRole("link", { name: "正文参考资料" });
        assert.equal(await bodyLink.evaluate((link) => getComputedStyle(link).textDecorationLine), "underline");

        await page.getByRole("heading", { name: "开始阅读" }).focus();
        await page.keyboard.press("Tab");
        assert.equal(await bodyLink.evaluate((link) => link.matches(":focus-visible")), true);
        assert.equal(await bodyLink.evaluate((link) => getComputedStyle(link).outlineStyle), "solid");
        assert.equal(await bodyLink.evaluate((link) => getComputedStyle(link).outlineWidth), "2px");
      }
      endLinkStyles.push(await page.locator(".content-reading__end a").evaluate((link) => {
        const style = getComputedStyle(link);
        return [style.color, style.fontSize, style.textDecorationLine, style.textUnderlineOffset, Boolean(link.querySelector("svg"))];
      }));
      const headingIds = await page.locator(".content-reading__body h2, .content-reading__body h3")
        .evaluateAll((headings) => headings.map((heading) => heading.id));
      assert.deepEqual(headingIds, ["开始阅读", "引用标题", "api", "api-1", "api-1-1", "重复章节", "重复章节-1", "中间位置", "正文末尾"]);
      assert.equal(new Set(headingIds).size, headingIds.length, "文章与作品标题 ID 均应唯一");
      for (const id of ["引用标题", "api", "api-1", "api-1-1"]) {
        assert.equal(await page.locator(`${toc} a[href="#${encodeURIComponent(id)}"]`).count(), 1, `目录应链接到 ${id}`);
      }

      await clickHeading(toc, "中间位置");
      const middleTop = await page.locator("#中间位置").evaluate((heading) => heading.getBoundingClientRect().top);
      assert.ok(Math.abs(middleTop - 112) <= 2, `有空间的章节应对齐阅读位置，top=${middleTop}`);
      const position = await page.evaluate(() => scrollY);
      await page.locator(`${toc} a[href="#${encodeURIComponent("中间位置")}"]`).click();
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - position) <= 2, "已在阅读视口内的标题应保持位置");

      await clickHeading(toc, "开始阅读");
      await clickHeading(toc, "重复章节-1");
      assert.equal(await page.locator("#重复章节-1").evaluate((heading) => heading.tagName), "H3");
      const readingLayout = page.locator(".content-reading__layout");
      const readingHeight = await readingLayout.evaluate((layout) => layout.offsetHeight);
      await clickHeading(toc, "正文末尾");
      assert.equal(await readingLayout.evaluate((layout) => layout.offsetHeight), readingHeight, "目录定位不应增加正文底部留白");
      const footerClearance = await page.locator(".public-content").evaluate((content) => {
        const radius = Number.parseFloat(getComputedStyle(content).getPropertyValue("--footer-reveal-radius"));
        return content.getBoundingClientRect().bottom - innerHeight - radius;
      });
      assert.ok(Math.abs(footerClearance) <= 2, `末尾定位应停在页脚揭开前，clearance=${footerClearance}`);

      {
        await page.mouse.move(500, 500);
        for (let index = 0; index < 12; index++) {
          const bottom = await page.locator(".public-content").evaluate((content) => content.getBoundingClientRect().bottom);
          if (bottom < 900) break;
          await page.mouse.wheel(0, 80);
          await settleScroll();
        }
        const reveal = await page.locator(".public-content").evaluate((content) => ({
          bottom: content.getBoundingClientRect().bottom,
          viewport: innerHeight,
          active: document.querySelector(".content-reading__contents a[aria-current='location']")?.hash,
        }));
        assert.ok(reveal.bottom < reveal.viewport, "正文末尾继续滚动后应开始揭开页脚");
        assert.ok(reveal.bottom > reveal.viewport - 120, `页脚应逐渐揭开，bottom=${reveal.bottom}`);
        assert.equal(decodeURIComponent(reveal.active.slice(1)), "正文末尾");
        await clickHeading(toc, "正文末尾");
        assert.ok(await page.locator(".public-content").evaluate((content) => content.getBoundingClientRect().bottom >= innerHeight),
          "页脚已露出时再次点击目录应回到正文范围");
      }
    }
    assert.deepEqual(endLinkStyles[0], endLinkStyles[1]);
    assert.equal(endLinkStyles[0][2], "underline");
    assert.equal(endLinkStyles[0][4], true);
  } finally {
    await context.close();
  }

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobilePage = await mobileContext.newPage();
  try {
    await mobilePage.goto(`${origin}/zh/articles/${articleId}`);
    const mobileContents = mobilePage.locator(".content-reading__contents-mobile");
    await mobilePage.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });
    assert.equal(await mobileContents.getAttribute("open"), null);
    await mobileContents.locator("summary").click();
    const keyboardLink = mobileContents.locator(`a[href="#${encodeURIComponent("中间位置")}"]`);
    await keyboardLink.focus();
    await keyboardLink.press("Enter");
    await mobilePage.waitForFunction(() => decodeURIComponent(location.hash.slice(1)) === "中间位置");
    await mobilePage.waitForFunction(() => document.activeElement?.id === "中间位置");
    assert.equal(await keyboardLink.getAttribute("aria-current"), "location");
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const mobileLayout = mobilePage.locator(".content-reading__layout");
    const mobileReadingHeight = await mobileLayout.evaluate((layout) => layout.offsetHeight);
    await mobileContents.locator(`a[href="#${encodeURIComponent("正文末尾")}"]`).click();
    await mobilePage.waitForFunction(() => {
      const heading = document.getElementById("正文末尾");
      const content = heading.closest(".public-content");
      const radius = Number.parseFloat(getComputedStyle(content).getPropertyValue("--footer-reveal-radius"));
      return heading.getBoundingClientRect().bottom <= innerHeight
        && Math.abs(content.getBoundingClientRect().bottom - innerHeight - radius) <= 2;
    });
    assert.equal(await mobileLayout.evaluate((layout) => layout.offsetHeight), mobileReadingHeight);
    await mobilePage.goBack();
    await mobilePage.waitForURL(/%E4%B8%AD%E9%97%B4%E4%BD%8D%E7%BD%AE$/);
    await mobilePage.goForward();
    await mobilePage.waitForURL(/%E6%AD%A3%E6%96%87%E6%9C%AB%E5%B0%BE$/);
  } finally {
    await mobileContext.close();
  }

  const reducedContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const reducedPage = await reducedContext.newPage();
  try {
    await reducedPage.addInitScript(() => {
      const scrollTo = window.scrollTo.bind(window);
      window.__scrollBehaviors = [];
      window.scrollTo = (...args) => {
        window.__scrollBehaviors.push(typeof args[0] === "object" ? args[0].behavior : "auto");
        scrollTo(...args);
      };
    });
    await reducedPage.goto(`${origin}/zh/articles/${articleId}`);
    const reducedToc = reducedPage.locator(".content-reading__contents");
    await reducedToc.waitFor({ state: "visible" });
    await reducedPage.locator(".content-reading__body [data-reading-current]").waitFor({ state: "attached" });
    const previousCalls = await reducedPage.evaluate(() => window.__scrollBehaviors.length);
    await reducedToc.locator(`a[href="#${encodeURIComponent("正文末尾")}"]`).click();
    await reducedPage.waitForFunction(() => decodeURIComponent(location.hash.slice(1)) === "正文末尾");
    const motionState = await reducedPage.evaluate((calls) => ({
      behavior: window.__scrollBehaviors.slice(calls).at(-1),
      footerPosition: getComputedStyle(document.querySelector(".public-footer")).position,
    }), previousCalls);
    assert.equal(motionState.behavior, "instant");
    assert.equal(motionState.footerPosition, "static");
  } finally {
    await reducedContext.close();
    await prisma.article.delete({ where: { id: articleId } });
    await prisma.project.delete({ where: { id: projectId } });
  }
});

test("文章撤下后从阅读页返回列表页顶部", { timeout: 45_000 }, async () => {
  const articleId = "http-article-old-c";
  const token = randomUUID();
  const ownerId = `article-return-owner-${randomUUID()}`;
  await prisma.user.create({
    data: {
      id: ownerId,
      name: "文章返回验收站长",
      email: ownerEmail,
      emailVerified: true,
      sessions: {
        create: {
          id: `article-return-session-${randomUUID()}`,
          token,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });
  await stopServer();
  await startServer(true);
  const cookie = sessionCookie(token);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const original = await prisma.article.findUnique({ where: { id: articleId } });
  assert.ok(original);

  async function submitArticle(intent) {
    const editorResponse = await fetch(`${origin}/admin/articles/${articleId}`, { headers: { cookie } });
    assert.equal(editorResponse.status, 200);
    const editor = await editorResponse.text();
    const form = getProjectForm(editor, (candidate) => candidate.includes(`value="${intent}"`));
    const response = await submitProjectAction(`/admin/articles/${articleId}`, form, {
      intent,
      title: original.title,
      excerpt: original.excerpt,
      bodyLanguage: original.bodyLanguage,
      body: original.body,
      slug: original.slug,
      tagIds: "",
    }, cookie);
    await response.arrayBuffer();
    assert.ok(response.status < 400, `文章${intent}失败：${response.status}`);
  }

  try {
    await page.goto(`${origin}/zh/articles?q=${encodeURIComponent("文章")}`);
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 6);
    await page.getByRole("link", { name: "加载更多文章" }).click();
    await page.waitForURL((url) => url.searchParams.get("limit") === "12");
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 8);
    await page.locator(".article-list-card__title:visible").filter({ hasText: /^较早文章 C$/ }).click();
    await page.waitForURL((url) => url.pathname.endsWith(`/articles/${articleId}`));

    await submitArticle("withdraw");
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/zh/articles" && url.searchParams.get("limit") === "12");
    await page.waitForFunction(() => [...document.querySelectorAll(".article-list-card__title")].filter((title) => title.checkVisibility()).length === 7);
    assert.equal(await page.getByRole("link", { name: "较早文章 C" }).count(), 0);
    await page.waitForFunction(() => scrollY === 0);
    assert.equal(await page.evaluate(() => scrollY), 0, "文章撤下后也应返回列表页顶部");
  } finally {
    await context.close();
    const article = await prisma.article.findUnique({ where: { id: articleId } });
    if (article?.status === "WITHDRAWN") await submitArticle("publish");
    await prisma.session.deleteMany({ where: { userId: ownerId } });
    await prisma.user.delete({ where: { id: ownerId } });
    await stopServer();
    await startServer();
  }
});

test("滚动到文章列表末尾时自动加载下一批", { timeout: 20_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  try {
    await page.goto(`${origin}/zh/articles`);
    const cards = page.locator(".articles-index__grid > li:visible");
    await cards.first().waitFor({ state: "visible" });
    assert.equal(await cards.count(), 5);
    await page.evaluate(() => {
      [...document.querySelectorAll(".articles-index__grid")]
        .find((grid) => grid.checkVisibility())?.scrollIntoView({ block: "end" });
    });
    await page.waitForFunction(() => [...document.querySelectorAll(".articles-index__grid > li")]
      .filter((card) => card.checkVisibility()).length === 7, null, { timeout: 8_000 });
    assert.equal(await cards.count(), 7);
  } finally {
    await context.close();
  }
});

test("站长可给文章关联和移除标签，公开主题列表即时更新", { timeout: 45_000 }, async () => {
  const ownerId = `tag-article-owner-${randomUUID()}`;
  const token = randomUUID();
  await prisma.user.create({
    data: {
      id: ownerId,
      name: "文章标签验收站长",
      email: ownerEmail,
      emailVerified: true,
      sessions: {
        create: {
          id: `tag-article-session-${randomUUID()}`,
          token,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });

  try {
    await stopServer();
    await startServer(true);
    const cookie = sessionCookie(token);
    const editorResponse = await fetch(`${origin}/admin/articles/new`, { headers: { cookie } });
    const editor = await editorResponse.text();
    assert.equal(editorResponse.status, 200);
    assert.match(editor, /name="tagIds"/);
    assert.match(editor, /AI/);

    const newArticleForm = getProjectForm(editor, (form) => form.includes('class="article-editor"'));
    const publishResponse = await submitProjectAction("/admin/articles/new", newArticleForm, {
      intent: "publish",
      title: "站长标签文章",
      excerpt: "通过后台关联主题标签。",
      bodyLanguage: "zh",
      body: "## 标签正文\n\n隔离数据库验收。",
      slug: "owner-tagged-article",
      tagIds: "http-tag-ai",
    }, cookie);
    assert.ok(publishResponse.status < 400, `发布带标签文章失败：${publishResponse.status}`);
    await publishResponse.arrayBuffer();

    let article = await prisma.article.findUnique({ where: { slug: "owner-tagged-article" }, include: { tags: true } });
    assert.deepEqual(article?.tags.map((tag) => tag.name), ["AI"]);
    let topicList = await (await fetch(`${origin}/zh/articles?tag=http-tag-ai`)).text();
    assert.match(topicList, /站长标签文章/);

    const editResponse = await fetch(`${origin}/admin/articles/${article?.id}`, { headers: { cookie } });
    const editPage = await editResponse.text();
    assert.equal(editResponse.status, 200);
    const editForm = getProjectForm(editPage, (form) => form.includes('class="article-editor"'));
    const saveResponse = await submitProjectAction(`/admin/articles/${article?.id}`, editForm, {
      intent: "save",
      title: "站长标签文章",
      excerpt: "通过后台关联主题标签。",
      bodyLanguage: "zh",
      body: "## 标签正文\n\n隔离数据库验收。",
      slug: "owner-tagged-article",
    }, cookie);
    assert.ok(saveResponse.status < 400, `移除文章标签失败：${saveResponse.status}`);
    await saveResponse.arrayBuffer();

    article = await prisma.article.findUnique({ where: { slug: "owner-tagged-article" }, include: { tags: true } });
    assert.equal(article?.status, "PUBLISHED");
    assert.equal(article?.tags.length, 0);
    topicList = await (await fetch(`${origin}/zh/articles?tag=http-tag-ai`)).text();
    assert.doesNotMatch(topicList, /站长标签文章/);
    const allArticles = await (await fetch(`${origin}/zh/articles`)).text();
    assert.match(allArticles, /站长标签文章/);
  } finally {
    await stopServer();
    await prisma.user.delete({ where: { id: ownerId } });
    await startServer(false);
  }
});

test("站长可新增、改名、移除标签，未授权请求不能修改", { smoke: true, timeout: 45_000 }, async () => {
  const ownerId = `tag-owner-${randomUUID()}`;
  const ownerToken = randomUUID();
  const visitorId = `tag-visitor-${randomUUID()}`;
  const visitorToken = randomUUID();
  await prisma.user.create({
    data: {
      id: ownerId,
      name: "标签验收站长",
      email: ownerEmail,
      emailVerified: true,
      sessions: {
        create: {
          id: `tag-session-${randomUUID()}`,
          token: ownerToken,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });
  await prisma.user.create({
    data: {
      id: visitorId,
      name: "标签验收访客",
      email: "tag-visitor@example.test",
      emailVerified: true,
      sessions: {
        create: {
          id: `tag-session-${randomUUID()}`,
          token: visitorToken,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });

  try {
    await stopServer();
    await startServer(true);
    const ownerCookie = sessionCookie(ownerToken);
    const visitorCookie = sessionCookie(visitorToken);
    const initialTagCount = await prisma.tag.count();
    for (const cookie of [undefined, visitorCookie]) {
      const response = await fetch(`${origin}/admin/articles/tags`, {
        headers: cookie ? { cookie } : {},
        redirect: "manual",
      });
      assert.ok([303, 307, 404].includes(response.status), `未授权读取后台标签应被拒绝，收到 ${response.status}`);
    }

    const pageResponse = await fetch(`${origin}/admin/articles/tags`, { headers: { cookie: ownerCookie } });
    const pageHtml = await pageResponse.text();
    assert.equal(pageResponse.status, 200);
    assert.match(pageHtml, /标签管理/);
    const tagContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await tagContext.addCookies([{ name: "better-auth.session_token", value: ownerCookie.slice("better-auth.session_token=".length), url: origin }]);
    const tagPage = await tagContext.newPage();
    try {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await tagPage.setViewportSize(viewport);
        const actions = [];
        for (const [path, role, name] of [
          ["/admin/articles", "link", "新建文章"],
          ["/admin/projects", "link", "新建作品"],
          ["/admin/articles/tags", "button", "新增标签"],
        ]) {
          await tagPage.goto(`${origin}${path}`);
          const action = tagPage.getByRole(role, { name, exact: true });
          const { contrast, ...appearance } = await action.evaluate((element) => {
            const style = getComputedStyle(element);
            const context = document.createElement("canvas").getContext("2d");
            const luminance = (color) => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = color;
              context.fillRect(0, 0, 1, 1);
              const [red, green, blue] = Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (value) => {
                const channel = value / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
            };
            const foreground = luminance(style.color);
            const background = luminance(style.backgroundColor);
            return {
              contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
              height: element.getBoundingClientRect().height,
              fontSize: style.fontSize,
              borderRadius: style.borderRadius,
            };
          });
          assert.ok(contrast >= 4.5, `${viewport.width}px ${name} 的文字对比度应至少为 4.5，收到 ${contrast}`);
          actions.push(appearance);
          if (role === "link" && viewport.width === 390) {
            await action.press("Enter");
            await tagPage.waitForURL(`${origin}${path}/new`);
          }
        }
        assert.deepEqual(actions, actions.map(() => actions[0]), `${viewport.width}px 的三个新建入口应使用相同尺寸`);
      }
      await tagPage.getByRole("button", { name: "新增标签" }).focus();
      await tagPage.getByRole("button", { name: "新增标签" }).press("Enter");
      const dialog = tagPage.getByRole("dialog");
      const createForm = getProjectForm(await dialog.innerHTML(), (form) => form.includes('value="create"'));
      for (const cookie of [undefined, visitorCookie]) {
        const response = await submitProjectAction("/admin/articles/tags", createForm, {
          name: `未授权标签-${cookie ? "visitor" : "anonymous"}`,
        }, cookie);
        assert.notEqual(response.status, 200);
        await response.arrayBuffer();
        assert.equal(await prisma.tag.count(), initialTagCount);
      }
      await dialog.getByRole("textbox").fill("临时主题");
      await dialog.getByRole("button", { name: "新增标签" }).click();
      const row = tagPage.getByRole("row", { name: /临时主题/ });
      await row.getByRole("button", { name: "改名" }).click();
      await dialog.getByRole("textbox").fill("工程实践");
      await dialog.getByRole("button", { name: "保存名称" }).click();
      await tagPage.getByRole("row", { name: /工程实践/ }).waitFor();
      assert.equal(await tagPage.getByRole("table").count(), 1);
      assert.equal(await tagPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await tagPage.getByRole("row", { name: /AI/ }).getByRole("button", { name: "改名" }).click();
      await dialog.getByRole("textbox").fill("人工智能");
      await dialog.getByRole("button", { name: "保存名称" }).click();
      await tagPage.getByRole("row", { name: /人工智能/ }).waitFor();
      assert.match(await (await fetch(`${origin}/zh/articles/http-article-ai`)).text(), /人工智能/);

      await tagPage.getByRole("row", { name: /人工智能/ }).getByRole("button", { name: "移除" }).click();
      const removeAiResponse = tagPage.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/admin/articles/tags"));
      await dialog.getByRole("button", { name: "移除" }).click();
      await removeAiResponse;
      await tagPage.getByRole("row", { name: /工程实践/ }).waitFor();
      await tagPage.getByRole("row", { name: /工程实践/ }).getByRole("button", { name: "移除" }).click();
      const removeCreatedResponse = tagPage.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/admin/articles/tags"));
      await dialog.getByRole("button", { name: "移除" }).click();
      await removeCreatedResponse;
      await tagPage.getByRole("status").filter({ hasText: "标签已移除" }).waitFor();
    } finally {
      await tagContext.close();
    }
    assert.equal(await prisma.tag.findUnique({ where: { name: "工程实践" } }), null);
    const remainingArticle = await prisma.article.findUnique({ where: { id: "http-article-ai" }, include: { tags: true } });
    assert.equal(remainingArticle?.status, "PUBLISHED");
    assert.equal(remainingArticle?.tags.length, 0);
    const publicList = await (await fetch(`${origin}/zh/articles`)).text();
    assert.match(publicList, /AI 技术文章/);
    assert.doesNotMatch(publicList, /人工智能/);
    const staleTag = await (await fetch(`${origin}/zh/articles?tag=http-tag-ai`)).text();
    assert.match(staleTag, /所选标签已失效/);

  } finally {
    await stopServer();
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, visitorId] } } });
    await startServer(false);
  }
});

test("首页未配置介绍、联系入口和社交链接时省略相应内容", async () => {
  for (const locale of ["zh", "en"]) {
    const response = await fetch(`${origin}/${locale}`);
    const html = await response.text();
    const renderedHtml = html.slice(0, html.indexOf("<script id=\"_R_\">"));

    assert.equal(response.status, 200);
    assert.doesNotMatch(renderedHtml, /联系我|Contact me/);
    assert.doesNotMatch(renderedHtml, /href="mailto:/);
    assert.doesNotMatch(renderedHtml, /public-footer__links/);
  }
});

test("站长分别管理首页精选顺序与上限，撤下内容可恢复位置并复用作品卡片入口", { timeout: 120_000 }, async () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerId = `featured-owner-${suffix}`;
  const token = randomUUID();
  const articleIds = Array.from({ length: 6 }, (_, index) => `featured-${suffix}-article-${index + 1}`);
  const projectIds = Array.from({ length: 4 }, (_, index) => `featured-${suffix}-project-${index + 1}`);
  const articleRanks = await prisma.article.findMany({ where: { featuredRank: { not: null } }, select: { id: true, featuredRank: true } });
  const projectRanks = await prisma.project.findMany({ where: { featuredRank: { not: null } }, select: { id: true, featuredRank: true } });
  let context;

  try {
    await prisma.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    await prisma.article.createMany({
      data: articleIds.map((id, index) => ({
        id,
        slug: id,
        title: `首页精选文章 ${index + 1}`,
        excerpt: "用于验证首页精选文章顺序。",
        bodyLanguage: "zh",
        body: "## 正文\n\n隔离数据库中的精选文章。",
        status: "PUBLISHED",
        firstPublishedAt: new Date(`2026-11-${String(10 + index).padStart(2, "0")}T00:00:00Z`),
      })),
    });
    await prisma.project.createMany({
      data: projectIds.map((id, index) => {
        const external = index === 1 || index === 3;
        return {
          id,
          slug: id,
          name: `首页精选作品 ${index + 1}`,
          description: "用于验证首页作品顺序和卡片入口。",
          type: "验收作品",
          cardTarget: external ? "EXTERNAL" : "INTERNAL",
          status: "PUBLISHED",
          url: external ? `https://${id}.example/open` : null,
          body: external ? null : "## 正文\n\n隔离数据库中的站内作品。",
          contentLanguage: external ? null : "zh",
          firstPublishedAt: new Date(`2026-11-${String(10 + index).padStart(2, "0")}T00:00:00Z`),
        };
      }),
    });
    await prisma.user.create({
      data: {
        id: ownerId,
        name: "首页精选验收站长",
        email: ownerEmail,
        emailVerified: true,
        sessions: {
          create: {
            id: `featured-session-${suffix}`,
            token,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        },
      },
    });

    await stopServer();
    await startServer(false);
    let response = await fetch(`${origin}/zh`);
    let html = await response.text();
    assert.equal(response.status, 200);
    assert.doesNotMatch(html, /id="featured-articles"|id="featured-projects"/);
    assert.doesNotMatch(html, /class="[^"]*\bhome-hero__explore\b[^"]*"/);

    await stopServer();
    await startServer(true);
    const cookie = sessionCookie(token);
    async function getAction(path, predicate) {
      const page = await fetch(`${origin}${path}`, { headers: { cookie } });
      assert.equal(page.status, 200, `无法读取管理页 ${path}`);
      return getProjectForm(await page.text(), predicate);
    }
    async function addFeatured(path, id) {
      const form = await getAction(path, (markup) => markup.includes('value="add"') && markup.includes(`name="id" value="${id}"`));
      const result = await submitProjectAction(path, form, { id, intent: "add" }, cookie);
      assert.ok(result.status < 400, `加入首页精选失败：${id}，状态 ${result.status}`);
      await result.arrayBuffer();
    }

    await addFeatured("/admin/articles", articleIds[0]);
    await addFeatured("/admin/articles", articleIds[1]);
    const adminContext = await browser.newContext();
    try {
      await adminContext.addCookies([{ name: "better-auth.session_token", value: cookie.slice("better-auth.session_token=".length), url: origin }]);
      const admin = await adminContext.newPage();
      const hydrationErrors = [];
      admin.on("console", (message) => {
        if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text());
      });
      for (const [path, id, title] of [
        ["articles", articleIds[1], "首页精选文章 2"],
        ["projects", projectIds[1], "首页精选作品 2"],
      ]) {
        if (path === "projects") {
          for (const projectId of projectIds.slice(0, 3)) await addFeatured("/admin/projects", projectId);
        }
        const filter = admin.getByLabel("首页精选", { exact: true });
        let releaseScripts;
        const scriptsReady = new Promise((resolve) => { releaseScripts = resolve; });
        await admin.route("**/_next/**/*.js*", async (route) => {
          await scriptsReady;
          await route.continue();
        });
        try {
          await admin.goto(`${origin}/admin/${path}`, { waitUntil: "commit" });
          await filter.waitFor();
          // 水合会重置筛选状态，脚本到达前必须禁用，否则快速点击会丢失。
          assert.equal(await filter.isDisabled(), true);
        } finally {
          releaseScripts();
          await admin.unrouteAll({ behavior: "wait" });
        }
        await filter.click();
        await admin.getByRole("option", { name: "已设为首页精选", exact: true }).click();
        const row = admin.getByRole("row").filter({ hasText: title });
        await row.getByRole("button", { name: `上移：${title}` }).click();
        await row.getByText("首页精选 · 第 1 位", { exact: true }).waitFor();
        assert.equal(await admin.locator("#admin-main table").count(), 1);
        await row.getByRole("button", { name: "操作" }).click();
        await admin.getByRole("menuitem", { name: "编辑" }).click();
        await admin.waitForURL(`**/admin/${path}/${id}`);
        await admin.locator(".admin-head").getByText("首页精选 · 第 1 位", { exact: true }).waitFor();
      }
      assert.deepEqual(hydrationErrors, []);
    } finally {
      await adminContext.close();
    }
    let form;
    for (const id of articleIds.slice(2, 5)) await addFeatured("/admin/articles", id);

    let adminHtml = await (await fetch(`${origin}/admin/articles`, { headers: { cookie } })).text();
    assert.match(adminHtml, /5\s*\/\s*5/);
    form = getProjectForm(adminHtml, (markup) => markup.includes('value="add"'));
    response = await submitProjectAction("/admin/articles", form, { id: articleIds[5], intent: "add" }, cookie);
    assert.ok(response.status < 400, `超限精选操作应安全忽略：${response.status}`);
    await response.arrayBuffer();
    assert.equal((await prisma.article.findUnique({ where: { id: articleIds[5] }, select: { featuredRank: true } })).featuredRank, null);

    form = await getAction("/admin/articles", (markup) =>
      markup.includes(`name="id" value="${articleIds[4]}"`) &&
      markup.includes('value="remove"') && markup.includes('name="intent"'),
    );
    response = await submitProjectAction("/admin/articles", form, { id: articleIds[4], intent: "remove" }, cookie);
    assert.ok(response.status < 400, `移出首页精选失败：${response.status}`);
    await response.arrayBuffer();
    assert.equal((await prisma.article.findUnique({ where: { id: articleIds[4] }, select: { featuredRank: true } })).featuredRank, null);
    await addFeatured("/admin/articles", articleIds[5]);
    assert.notEqual((await prisma.article.findUnique({ where: { id: articleIds[5] }, select: { featuredRank: true } })).featuredRank, null);

    adminHtml = await (await fetch(`${origin}/admin/projects`, { headers: { cookie } })).text();
    assert.match(adminHtml, /3\s*\/\s*3/);
    form = getProjectForm(adminHtml, (markup) => markup.includes('value="add"'));
    response = await submitProjectAction("/admin/projects", form, { id: projectIds[3], intent: "add" }, cookie);
    assert.ok(response.status < 400, `超限作品精选操作应安全忽略：${response.status}`);
    await response.arrayBuffer();

    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let page = await navigateToHome(
      context,
      "/zh",
      () => {
        const visibleCount = (selector) =>
          [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility()).length;
        return visibleCount("#featured-articles .home-featured__article") === 5 &&
          visibleCount("#featured-projects .works-card") === 3;
      },
      undefined,
      false,
    );
    assert.equal(await page.getByText("滚动浏览 · 选择作品可预览", { exact: true }).count(), 0);
    assert.equal(await page.getByText("相对阶段示意，具体节奏随项目而定。", { exact: true }).count(), 0);
    const prompt = page.locator(".home-hero__explore:visible");
    assert.equal(await prompt.count(), 1);
    assert.equal((await prompt.locator(".home-hero__explore-label").textContent()).trim(), "Explore Below");
    assert.equal(await prompt.locator("svg[aria-hidden=true]").count(), 1);
    assert.equal((await prompt.locator(".home-hero__explore-description").innerText()).trim(), "向下浏览精选文章");
    assert.equal(await prompt.evaluate((element) => element.tagName), "P");
    assert.equal(await prompt.getAttribute("aria-hidden"), "true");
    assert.equal(await prompt.getAttribute("tabindex"), null);
    assert.equal(await prompt.locator("a, button, [tabindex]").count(), 0);

    let articleCards = page.locator("#featured-articles .home-featured__article:visible");
    assert.equal(await articleCards.count(), 5);
    assert.deepEqual(await articleCards.locator(".article-card__title").allTextContents(), [
      "首页精选文章 2", "首页精选文章 1", "首页精选文章 3", "首页精选文章 4", "首页精选文章 6",
    ]);
    assert.equal(await articleCards.locator(".article-card__title").first().getAttribute("href"), `/zh/articles/${articleIds[1]}`);
    assert.deepEqual(
      await page.locator(".home-featured-articles:visible, .home-particle-transition:visible, .home-featured-projects:visible")
        .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-home-motion"))),
      ["featured-articles", "particle-transition", "home-projects"],
    );

    page = await navigateToHome(
      context,
      "/en",
      () => {
        const visible = (selector) => [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility());
        return visible("#featured-articles .article-card__title").length === 5 &&
          visible("#featured-projects-title").some((element) => element.textContent === "Selected works");
      },
      page,
      false,
    );
    await page.getByRole("heading", { name: "Featured articles" }).waitFor();
    assert.equal(await page.getByText("Scroll to explore · Select a work to preview", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Relative stages only; the pace depends on each project.", { exact: true }).count(), 0);
    assert.equal(
      await page.locator(".home-hero__explore-description:visible").innerText(),
      "Scroll to explore featured articles",
    );
    assert.equal(await page.locator("#featured-articles .article-card__title:visible").count(), 5);
    assert.equal(await page.locator("#featured-projects-title:visible").innerText(), "Selected works");
    page = await navigateToHome(
      context,
      "/zh",
      () => [...document.querySelectorAll("#featured-projects .works-card")]
        .filter((element) => element.checkVisibility()).length === 3,
      page,
      false,
    );

    let homeProjects = page.locator("#featured-projects .works-card:visible");
    assert.equal(await homeProjects.count(), 3);
    assert.deepEqual(await homeProjects.locator(".works-card__title").allTextContents(), [
      "首页精选作品 2", "首页精选作品 1", "首页精选作品 3",
    ]);
    const internalHomeCard = homeProjects.filter({ hasText: "首页精选作品 1" });
    const externalHomeCard = homeProjects.filter({ hasText: "首页精选作品 2" });
    assert.equal(await internalHomeCard.locator(".works-card__link").getAttribute("href"), `/zh/projects/${projectIds[0]}`);
    assert.equal(await externalHomeCard.locator(".works-card__link").getAttribute("href"), `https://${projectIds[1]}.example/open`);

    await page.close();
    page = await context.newPage();
    await page.goto(`${origin}/zh/projects`, { waitUntil: "commit" });
    const projectList = page.locator(".works-grid .works-card");
    await page.waitForFunction(
      () => [...document.querySelectorAll(".works-grid .works-card")].some((card) => card.textContent.includes("首页精选作品 4")),
      null,
      { timeout: 15_000 },
    );
    assert.equal(await projectList.filter({ hasText: "首页精选作品 4" }).count(), 1, "未精选作品仍保留在作品列表");
    assert.equal(
      await projectList.filter({ hasText: "首页精选作品 1" }).locator(".works-card__link").getAttribute("href"),
      `/zh/projects/${projectIds[0]}`,
    );
    assert.equal(
      await projectList.filter({ hasText: "首页精选作品 2" }).locator(".works-card__link").getAttribute("href"),
      `https://${projectIds[1]}.example/open`,
    );

    let articleEditor = await (await fetch(`${origin}/admin/articles/${articleIds[1]}`, { headers: { cookie } })).text();
    form = getProjectForm(articleEditor, (markup) => markup.includes('class="article-editor"'));
    response = await submitProjectAction(`/admin/articles/${articleIds[1]}`, form, { intent: "withdraw" }, cookie);
    assert.ok(response.status < 400, `撤下精选文章失败：${response.status}`);
    await response.arrayBuffer();
    page = await navigateToHome(
      context,
      "/zh",
      () => [...document.querySelectorAll("#featured-articles .home-featured__article")]
        .filter((element) => element.checkVisibility()).length === 4,
      page,
      false,
    );
    articleCards = page.locator("#featured-articles .home-featured__article:visible");
    assert.deepEqual(await articleCards.locator(".article-card__title").allTextContents(), [
      "首页精选文章 1", "首页精选文章 3", "首页精选文章 4", "首页精选文章 6",
    ]);
    adminHtml = await (await fetch(`${origin}/admin/articles`, { headers: { cookie } })).text();
    assert.match(adminHtml, /5\s*\/\s*5/);
    form = getProjectForm(adminHtml, (markup) => markup.includes('value="add"'));
    response = await submitProjectAction("/admin/articles", form, { id: articleIds[4], intent: "add" }, cookie);
    assert.ok(response.status < 400, `撤下期间不能占用保留精选位置：${response.status}`);
    await response.arrayBuffer();
    assert.equal((await prisma.article.findUnique({ where: { id: articleIds[4] }, select: { featuredRank: true } })).featuredRank, null);

    articleEditor = await (await fetch(`${origin}/admin/articles/${articleIds[1]}`, { headers: { cookie } })).text();
    form = getProjectForm(articleEditor, (markup) => markup.includes('class="article-editor"'));
    response = await submitProjectAction(`/admin/articles/${articleIds[1]}`, form, {
      intent: "publish",
      title: "首页精选文章 2",
      excerpt: "用于验证首页精选文章顺序。",
      bodyLanguage: "zh",
      body: "## 正文\n\n隔离数据库中的精选文章。",
      slug: articleIds[1],
    }, cookie);
    assert.ok(response.status < 400, `重新发布精选文章失败：${response.status}`);
    await response.arrayBuffer();
    page = await navigateToHome(
      context,
      "/zh",
      () => [...document.querySelectorAll("#featured-articles .article-card__title")]
        .find((element) => element.checkVisibility())?.textContent === "首页精选文章 2",
      page,
      false,
    );
    articleCards = page.locator("#featured-articles .home-featured__article:visible");
    assert.equal(await articleCards.locator(".article-card__title").first().textContent(), "首页精选文章 2");

    adminHtml = await (await fetch(`${origin}/admin/projects/${projectIds[1]}`, { headers: { cookie } })).text();
    form = getProjectForm(adminHtml, (markup) =>
      markup.includes('class="admin-project-action"') &&
      markup.includes(`name="id" value="${projectIds[1]}"`) &&
      markup.includes("撤下作品"),
    );
    response = await submitProjectAction(`/admin/projects/${projectIds[1]}`, form, { id: projectIds[1] }, cookie);
    assert.ok(response.status < 400, `撤下精选作品失败：${response.status}`);
    await response.arrayBuffer();
    page = await navigateToHome(
      context,
      "/zh",
      () => [...document.querySelectorAll("#featured-projects .works-card")]
        .filter((element) => element.checkVisibility()).length === 2,
      page,
      false,
    );
    homeProjects = page.locator("#featured-projects .works-card:visible");
    assert.deepEqual(await homeProjects.locator(".works-card__title").allTextContents(), [
      "首页精选作品 1", "首页精选作品 3",
    ]);

    adminHtml = await (await fetch(`${origin}/admin/projects/${projectIds[1]}`, { headers: { cookie } })).text();
    form = getProjectForm(adminHtml, (markup) =>
      markup.includes('class="admin-project-action"') &&
      markup.includes(`name="id" value="${projectIds[1]}"`) &&
      markup.includes("重新发布"),
    );
    response = await submitProjectAction(`/admin/projects/${projectIds[1]}`, form, { id: projectIds[1] }, cookie);
    assert.ok(response.status < 400, `重新发布精选作品失败：${response.status}`);
    await response.arrayBuffer();
    page = await navigateToHome(
      context,
      "/zh",
      () => [...document.querySelectorAll("#featured-projects .works-card__title")]
        .find((element) => element.checkVisibility())?.textContent === "首页精选作品 2",
      page,
      false,
    );
    homeProjects = page.locator("#featured-projects .works-card:visible");
    assert.equal(await homeProjects.locator(".works-card__title").first().textContent(), "首页精选作品 2");
  } finally {
    await context?.close();
    await stopServer();
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.article.deleteMany({ where: { id: { in: articleIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.article.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    for (const article of articleRanks) {
      await prisma.article.update({ where: { id: article.id }, data: { featuredRank: article.featuredRank } });
    }
    for (const project of projectRanks) {
      await prisma.project.update({ where: { id: project.id }, data: { featuredRank: project.featuredRank } });
    }
    await startServer(false);
  }
});

test("双语首页按界面语言显示固定文案", async () => {
  for (const [locale, copy] of [
    ["zh", [
      "软件也有手感。",
      "代码写到最后，<br/>是给人用的。",
      "<span>从一个想法，</span><span",
      '<h2 id="process-title">让想法，',
      "上线后，再根据实际反馈往下做。",
      "想打磨一个界面、做一个应用，或者让 AI 接手一项重复工作，都可以来聊。",
      "<h3>UI 与交互设计</h3>",
    ]],
    ["en", [
      "Software\nhas a feel.",
      "We write code<br/>for people.",
      "<span>From an idea,</span><span",
      '<h2 id="process-title">Ideas, ',
      "After launch, we use real feedback to decide what comes next.",
      "Want to refine an interface, build an app, or hand a repetitive task over to AI? Let’s talk.",
      "<h3>UI and interaction design</h3>",
    ]],
  ]) {
    const response = await fetch(`${origin}/${locale}`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, new RegExp(`<html[^>]*lang="${locale}"`));
    for (const expected of copy) assert.ok(html.includes(expected), `${locale}: ${expected}`);
  }
});

test("首页中文短句和英文主标题在不同屏宽都显示两行", async () => {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    for (const [locale, selector] of [["zh", ".hero__left"], ["en", ".hero__heading"]]) {
      await page.goto(`${origin}/${locale}`);
      await page.evaluate(() => document.fonts.ready);
      for (const width of [320, 768, 1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const { lines, right } = await page.locator(selector).evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return { lines: bounds.height / parseFloat(getComputedStyle(element).lineHeight), right: bounds.right };
        });
        assert.ok(Math.abs(lines - 2) < 0.05, `${locale} ${width}px: ${lines} 行`);
        assert.ok(right <= width, `${locale} ${width}px: 文案超出视口`);
      }
    }
  } finally {
    await page.close();
  }
});

test("未配置介绍时双语首页均不显示介绍段落", async () => {
  await prisma.siteSetting.create({ data: { id: 1 } });
  for (const locale of ["zh", "en"]) {
    const page = await browser.newPage();
    try {
      await page.goto(`${origin}/${locale}`);
      assert.equal(await page.locator(".hero__description p").count(), 0);
    } finally {
      await page.close();
    }
  }
});

test("站点设置在中英文首页共用原文并按序展示", async () => {
  await prisma.siteSetting.deleteMany({ where: { id: 1 } });
  await prisma.siteSetting.create({
    data: {
      id: 1,
      heroIntroduction: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
      heroIntroductionEn: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
      contactUrl: "mailto:hello@example.com",
      socialLinks: [
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
        { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
      ],
    },
  });
  await stopServer();
  await startServer();

  for (const locale of ["zh", "en"]) {
    const response = await fetch(`${origin}/${locale}`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /为真实任务构建清晰、可靠的产品。/);
    assert.match(html, /保留第二行。/);
    assert.match(html, /href="mailto:hello@example\.com"/);
    assert.match(html, /GitHub/);
    assert.match(html, /个人主页/);
    assert.ok(html.indexOf("GitHub") < html.indexOf("个人主页"));
  }
});

test("手机精选文章与过渡文案叠加静态点云时保持可读，首屏完整淡出", { timeout: 90_000 }, async () => {
  const articleIds = [1, 2, 3].map((rank) => `home-cloud-readability-${rank}-${randomUUID()}`);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return type === "webgl" || type === "webgl2" ? null : getContext.call(this, type, options);
    };
  });
  await prisma.article.createMany({
    data: articleIds.map((id, index) => ({
      id,
      slug: id,
      title: `手机精选文章可读性测试 ${index + 1}`,
      excerpt: "检查静态点云背景上的精选文字和首屏淡出。",
      bodyLanguage: "zh",
      body: "## 可读性\\n\\n点云背景不应遮挡文章摘要。",
      status: "PUBLISHED",
      featuredRank: index + 1,
      firstPublishedAt: new Date(Date.now() - index * 86_400_000),
    })),
  });
  await stopServer();
  await startServer();

  try {
    const page = await context.newPage();
    await page.goto(`${origin}/zh`);
    await page.locator('[data-character-stage="static-fallback"]').waitFor({ timeout: 20_000 });
    await page.locator("#featured-articles .article-showcase__link").first().waitFor({ state: "visible" });
    const anchor = await page.evaluate(() => {
      const section = document.querySelector("#featured-articles");
      return section.getBoundingClientRect().top + window.scrollY + 0.8 * window.innerHeight;
    });
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), anchor);
    await page.waitForFunction(() => {
      const image = document.querySelector('.home-stage-stills [data-stage-still="featured"] img');
      return image?.complete && image.naturalWidth > 0;
    });
    await page.waitForFunction(() => document.querySelector(".home-stage-stills")?.dataset.still === "featured", null, { timeout: 10_000 });
    await page.waitForFunction(
      () => Number(getComputedStyle(document.querySelector(".home-hero__character")).opacity) === 0,
      null,
      { timeout: 10_000 },
    );

    const state = await page.evaluate(() => {
      const link = document.querySelector("#featured-articles .article-showcase__link");
      const description = document.querySelector("#featured-articles .article-showcase__description");
      return {
        visualViewportHeight: window.visualViewport?.height,
        innerHeight: window.innerHeight,
        articleShadow: link && getComputedStyle(link).textShadow,
        excerptShadow: description && getComputedStyle(description).textShadow,
        characterOpacity: getComputedStyle(document.querySelector(".home-hero__character")).opacity,
        heroOpacity: getComputedStyle(document.querySelector(".hero__content")).opacity,
        wordmark: document.querySelector(".hero__title")?.innerText.replace(/\s/g, ""),
        still: document.querySelector(".home-stage-stills")?.dataset.still,
      };
    });
    assert.match(state.articleShadow, /18px.*32px/, JSON.stringify(state));
    assert.match(state.excerptShadow, /18px.*32px/, JSON.stringify(state));
    assert.equal(state.characterOpacity, "0", JSON.stringify(state));
    assert.equal(state.heroOpacity, "0", JSON.stringify(state));
    assert.equal(state.wordmark, "LAWSON");
    assert.equal(state.still, "featured");
    assert.ok(state.visualViewportHeight > 0, JSON.stringify(state));

    const transition = await page.evaluate(() => {
      const copy = document.querySelector(".particle-transition__copy");
      return copy && getComputedStyle(copy).textShadow;
    });
    assert.match(transition, /18px.*32px/, String(transition));
  } finally {
    await context.close();
    await prisma.article.deleteMany({ where: { id: { in: articleIds } } });
    await stopServer();
    await startServer();
  }
});

test("首页无 WebGL 或减少动态时保留星空与人物，列表和详情仍有静态点云", { timeout: 90_000 }, async () => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const viewport = reducedMotion === "reduce" ? { width: 390, height: 844 } : { width: 1280, height: 900 };
    const context = await browser.newContext({ viewport, reducedMotion });
    try {
      const page = await context.newPage();
      if (reducedMotion === "no-preference") {
        await page.addInitScript(() => {
          const getContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, options) {
            return type === "webgl" || type === "webgl2" ? null : getContext.call(this, type, options);
          };
        });
      }
      await page.goto(`${origin}/zh`);
      await page.waitForFunction((motion) => {
        const stills = document.querySelector(".home-stage-stills");
        return !!stills?.style.getPropertyValue("--still-end-opacity") &&
          (motion === "reduce" || document.documentElement.classList.contains("lenis"));
      }, reducedMotion, { timeout: 15_000 });
      await page.locator('[data-character-stage="static-fallback"]').waitFor({ timeout: 15_000 });
      for (const [section, still] of [["transition", "stars"], ["process", "process"], ["services", "services"], ["transition", "stars"]]) {
        await page.locator(`[data-screen="${section}"]:visible`).evaluate((element) => {
          window.scrollTo({ top: element.getBoundingClientRect().top + window.scrollY, behavior: "instant" });
        });
        await page.waitForFunction((stage) => {
          const layer = document.querySelector(`.home-stage-stills[data-still="${stage}"]`);
          const picture = layer?.querySelector(`[data-stage-still="${stage}"]`);
          const image = picture?.querySelector("img");
          return image?.complete && image.naturalWidth > 0 && getComputedStyle(picture).opacity === "1" && layer.checkVisibility();
        }, still, { timeout: 10_000 });
      }

      for (const path of ["articles", "articles/http-article-new", "projects", "projects/http-internal"]) {
        const response = await page.goto(`${origin}/zh/${path}`);
        assert.equal(response.status(), 200, path);
        const renderedFallback = await page.waitForFunction(() => {
          const element = [...document.querySelectorAll("main .public-cloud__fallback")].find((node) => node.checkVisibility());
          if (!element) return false;
          const { opacity, backgroundImage } = getComputedStyle(element);
          return opacity && backgroundImage ? { opacity, backgroundImage } : false;
        }, null, { timeout: 15_000 });
        const fallback = await renderedFallback.jsonValue();
        await renderedFallback.dispose();
        assert.equal(fallback.opacity, "1", path);
        assert.match(fallback.backgroundImage, /public-cloud-(?:detail-)?(?:desktop|mobile)\.webp/, path);
      }
    } finally {
      await context.close();
    }
  }
});

test("首页跨页回访后人物降级与星空阶段保持可见", { timeout: 240_000 }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 0.25 });
  const page = await context.newPage();
  const articleId = `home-return-${randomUUID()}`;
  let phase = "首次渲染";
  let lastWebglDiagnostics = "尚未采集";
  let failed = false;
  const captureWebglDiagnostics = async () => {
    try {
      const current = await Promise.race([
        webglDiagnostics(page),
        delay(1_000, null, { ref: false }),
      ]);
      if (current) lastWebglDiagnostics = JSON.stringify(current);
    } catch {
      // 浏览器已关闭时仍可输出上一次采集的状态。
    }
  };
  const diagnostic = () => `阶段：${phase}；URL：${page.url()}；WebGL（最近采集）：${lastWebglDiagnostics}`;
  const onAbort = () => console.error(`首页回访用例已中止：${diagnostic()}`);
  t.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await preserveCanvasPixels(page);
    await observeWebglEvents(page);
    await prisma.article.create({
      data: {
        id: articleId,
        slug: articleId,
        title: "首页回访复现文章",
        excerpt: "测试真实站内链接回到首页。",
        bodyLanguage: "zh",
        body: "## 回访\n\n测试正文。",
        status: "PUBLISHED",
        featuredRank: 1,
        firstPublishedAt: new Date(),
      },
    });
    await stopServer();
    await startServer();
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(() => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered", null, { timeout: 30_000 });
    await captureWebglDiagnostics();
    phase = "文章返回";
    const featuredArticle = page.locator("#featured-articles .article-showcase__link").first();
    await featuredArticle.click();
    await page.waitForURL(/\/zh\/articles\//);
    await page.getByRole("link", { name: "首页", exact: true }).click();
    await page.waitForURL(`${origin}/zh`);
    await page.waitForFunction(() => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered", null, { timeout: 30_000 });
    await captureWebglDiagnostics();

    const returned = await page.evaluate(() => {
      const stage = [...document.querySelectorAll(".home-hero__character")].find((element) => element.checkVisibility());
      const image = stage?.querySelector("img");
      const canvas = stage?.querySelector("canvas");
      const transition = document.querySelector(".home-particle-transition__copy");
      return {
        opacity: stage ? getComputedStyle(stage).opacity : "missing",
        imageOpacity: image ? getComputedStyle(image).opacity : "missing",
        imageLoaded: Boolean(image?.complete && image.naturalWidth),
        canvasPresent: Boolean(canvas),
        contextLost: canvas?.getContext("webgl2")?.isContextLost() ?? null,
        transitionOpacity: transition ? getComputedStyle(transition).opacity : "missing",
      };
    });
    assert.ok(Number(returned.opacity) > 0, `回访后人物层应可见：${JSON.stringify(returned)}`);
    assert.ok(returned.canvasPresent || (returned.imageLoaded && Number(returned.imageOpacity) > 0), `回访后人物应有可见图像：${JSON.stringify(returned)}`);

    const transitionSection = page.locator(".home-particle-transition:visible");
    await transitionSection.evaluate((section) => window.scrollTo(0, section.getBoundingClientRect().top + window.scrollY));
    // 跨过实际的 8 秒首帧保护，检查已绘制的画布是否被误卸载。
    await delay(8_300);
    const returnedCharacter = page.locator(".home-hero__character:visible");
    assert.equal(await returnedCharacter.getAttribute("data-character-stage"), "rendered", JSON.stringify(await webglDiagnostics(page)));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => window.scrollY === 0);
    const returnedCanvas = returnedCharacter.locator("canvas:visible");
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector(".home-hero__character")).opacity) > 0);
    const returnedPixels = await readCanvasPixels(returnedCanvas);
    assert.ok(returnedPixels.some((channel, index) => index % 4 !== 3 && channel > 24), "反向滚动回首屏后点云应有非黑像素");

    phase = "语言切换";
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await page.waitForURL(`${origin}/en`);
    await page.getByRole("button", { name: "中", exact: true }).click();
    await page.waitForURL(`${origin}/zh`);
    await page.waitForFunction(() => [...document.querySelectorAll(".home-hero__character")]
      .some((element) => element.checkVisibility() && element.dataset.characterStage === "rendered"), null, { timeout: 30_000 });
    await captureWebglDiagnostics();

    await page.evaluate(() => {
      const transition = document.querySelector(".home-particle-transition");
      if (transition) window.scrollTo(0, transition.getBoundingClientRect().top + window.scrollY + 0.2 * innerHeight);
    });
    await page.waitForTimeout(800);
    const canvas = page.locator(".home-character__canvas canvas:visible").first();
    let litPixels = 0;
    for (let attempt = 0; attempt < 20 && litPixels === 0; attempt++) {
      const pixels = await readCanvasPixels(canvas);
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 24) litPixels++;
      }
      if (litPixels === 0) await delay(100);
    }
    assert.ok(litPixels > 0, `回访后星空人物画布应有非黑像素：${litPixels}`);
    const transitionOpacity = await page.locator(".particle-transition__copy:visible").evaluate((element) => getComputedStyle(element).opacity);
    assert.ok(Number(transitionOpacity) > 0, `星空扩散阶段文案应可见：${transitionOpacity}`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);

    phase = "上下文恢复";
    await page.evaluate(() => {
      const canvas = [...document.querySelectorAll(".home-character__canvas canvas")].find((element) => element.checkVisibility());
      window.__loseContext = canvas?.getContext("webgl2")?.getExtension("WEBGL_lose_context");
      window.__loseContext?.loseContext();
    });
    await page.waitForFunction(() => [...document.querySelectorAll(".home-hero__character")]
      .some((element) => element.checkVisibility() && element.dataset.characterStage === "static-fallback"), null, { timeout: 15_000 });
    const fallback = await page.locator(".home-hero__character:visible").evaluate((element) => ({
      opacity: getComputedStyle(element).opacity,
      imageOpacity: getComputedStyle(element.querySelector("img")).opacity,
      imageLoaded: Boolean(element.querySelector("img").naturalWidth),
    }));
    assert.ok(Number(fallback.opacity) > 0 && Number(fallback.imageOpacity) > 0 && fallback.imageLoaded, `WebGL 丢失后静态人物必须可见：${JSON.stringify(fallback)}`);
    assert.equal(await page.locator(".home-character__canvas canvas:visible").count(), 1);
    await page.evaluate(() => window.__loseContext.restoreContext());
    await page.waitForFunction(() => [...document.querySelectorAll(".home-hero__character")]
      .some((element) => element.checkVisibility() && element.dataset.characterStage === "rendered"), null, { timeout: 30_000 });
    const restoredPixels = await readCanvasPixels(page.locator(".home-character__canvas canvas:visible").first());
    assert.ok(restoredPixels.some((channel, index) => index % 4 !== 3 && channel > 24), "恢复后画布应有非黑像素");
  } catch (error) {
    failed = true;
    if (!t.signal.aborted) {
      await captureWebglDiagnostics();
      console.error(`首页回访用例失败：${diagnostic()}`);
    }
    throw error;
  } finally {
    phase = "清理";
    try {
      await context.close();
      await prisma.article.deleteMany({ where: { id: articleId } });
      // 直接删除测试数据后，重启服务以清除首页精选缓存。
      await stopServer();
      await startServer();
    } catch (error) {
      console.error(`首页回访用例清理失败：${diagnostic()}`, error);
      if (!failed) throw error;
    } finally {
      t.signal.removeEventListener("abort", onAbort);
    }
  }
});

test("首页没有精选文章时隐藏滚动提示", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  try {
    for (const locale of ["zh", "en"]) {
      await page.goto(`${origin}/${locale}`);
      assert.equal(await page.locator(".home-hero__explore").count(), 0);
    }
  } finally {
    await context.close();
  }
});

test("首页文案和入口随滚动淡出，手机页面仍可正常滚动", { timeout: 120_000 }, async () => {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const desktopPage = await desktop.newPage();
    await desktopPage.goto(`${origin}/zh`);
    await desktopPage.waitForFunction(() => document.documentElement.classList.contains("lenis"), null, { timeout: 30_000 });
    await desktopPage.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 30_000 },
    );
    const desktopHeading = await desktopPage.getByRole("heading", { name: "软件也有手感。" }).boundingBox();
    const desktopSlogan = await desktopPage.locator(".hero__left").boundingBox();
    const desktopAction = await desktopPage.locator(".proto-cta").boundingBox();
    assert.ok(desktopHeading.x > 640);
    assert.ok(Math.abs(desktopSlogan.x - desktopAction.x) < 2);
    assert.ok(desktopSlogan.y + desktopSlogan.height < desktopAction.y);
    await desktopPage.evaluate(() => window.scrollTo({ top: innerHeight * 0.75, behavior: "instant" }));
    await desktopPage.waitForFunction(
      () => Number(getComputedStyle(document.querySelector(".proto-cta")).opacity) < 0.5,
      null,
      { timeout: 5_000 },
    );
    assert.ok(Number(await desktopPage.locator(".hero__right").evaluate((element) => getComputedStyle(element).opacity)) < 0.5);
  } finally {
    await desktop.close();
  }

  // 释放桌面点云上下文并等移动端首帧就绪后再发触摸手势，避免软渲染争抢吞掉滚动。
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  try {
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(`${origin}/zh`);
    await mobilePage.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 30_000 },
    );
    const mobileIntroduction = await mobilePage.locator(".hero__description:visible").boundingBox();
    const mobileAction = await mobilePage.locator(".proto-cta").boundingBox();
    const mobileSlogan = await mobilePage.locator(".hero__left").boundingBox();
    assert.ok(mobileIntroduction.y + mobileIntroduction.height <= mobileAction.y);
    assert.ok(mobileAction.y + mobileAction.height <= mobileSlogan.y);
    const touch = await mobilePage.context().newCDPSession(mobilePage);
    await mobilePage.evaluate(() => {
      window.__touchEventCounts = { touchstart: 0, touchmove: 0, touchend: 0 };
      for (const name of Object.keys(window.__touchEventCounts)) {
        window.addEventListener(name, () => window.__touchEventCounts[name] += 1, { passive: true });
      }
    });
    const touchPoints = (y) => [{ id: 1, x: 24, y, radiusX: 1, radiusY: 1, force: 1 }];
    // 注入真实 touchStart/touchMove/touchEnd，并由浏览器默认行为滚动页面。
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touchPoints(760) });
    for (const y of [680, 600, 520, 440]) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touchPoints(y) });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await mobilePage.waitForFunction(() => window.__touchEventCounts.touchend > 0, null, { timeout: 15_000 });
    const touchEvents = await mobilePage.evaluate(() => window.__touchEventCounts);
    assert.ok(touchEvents.touchstart > 0, "触摸滚动应分发 touchstart");
    assert.ok(touchEvents.touchmove > 0, "触摸滚动应分发 touchmove");
    assert.ok(touchEvents.touchend > 0, "触摸滚动应分发 touchend");
    await mobilePage.waitForFunction(() => scrollY >= 150, null, { timeout: 15_000 });
    await mobilePage.waitForFunction(() => Number(getComputedStyle(document.querySelector(".proto-cta")).opacity) < 1);
    assert.ok(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await mobilePage.evaluate(() => scrollY > 0));
    await touch.detach();
  } finally {
    await mobile.close();
  }
});

test("最后一篇精选文章与胶囊视频之间可双向滚动一次完成过渡", { timeout: 120_000 }, async () => {
  const articleIds = ["http-article-ai", "http-article-writing"];
  const previousRanks = await prisma.article.findMany({ where: { id: { in: articleIds } }, select: { id: true, featuredRank: true } });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    for (const [index, id] of articleIds.entries()) {
      await prisma.article.update({ where: { id }, data: { featuredRank: index + 2 } });
    }
    await stopServer();
    await startServer();
    const page = await context.newPage();
    // 隔离滚轮时序，避免测试环境中的 WebGL 软件渲染推迟输入。
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, options) {
        return type === "webgl" || type === "webgl2" ? null : getContext.call(this, type, options);
      };
    });
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(() => document.documentElement.classList.contains("lenis") &&
      document.querySelector(".particle-transition")?.dataset.mediaReady === "true" &&
      document.querySelectorAll(".article-showcase__item").length >= 2);
    const articleStart = await page.evaluate(() => {
      const articles = document.querySelector(".article-showcase");
      const top = articles.getBoundingClientRect().top + scrollY + 0.8 * innerHeight;
      window.scrollTo({ top, behavior: "instant" });
      return top;
    });
    await page.waitForFunction((top) => Math.abs(scrollY - top) <= 1 &&
      !document.documentElement.classList.contains("lenis-scrolling"), articleStart);
    await page.mouse.move(400, 400);
    await page.evaluate(() => {
      window.__slowScrollWheelCount = 0;
      window.__slowScrollWheelAt = 0;
      window.addEventListener("wheel", () => {
        window.__slowScrollWheelCount += 1;
        window.__slowScrollWheelAt = performance.now();
      }, { capture: true, passive: true });
    });
    let previousPosition = articleStart;
    for (let index = 0; index < 5; index += 1) {
      await page.evaluate(() => {
        window.__slowScrollStableFrames = 0;
        window.__lastSlowScrollY = scrollY;
      });
      await page.mouse.wheel(0, 8);
      // 等待滚轮进入闲置判定窗口且 Lenis 平滑滚动收敛稳定，避免受渲染帧率抖动影响。
      await page.waitForFunction((expectedWheelCount) => {
        if (window.__slowScrollWheelCount < expectedWheelCount) return false;
        if (performance.now() - window.__slowScrollWheelAt < 350) return false;
        if (document.documentElement.classList.contains("lenis-scrolling")) {
          window.__slowScrollStableFrames = 0;
          window.__lastSlowScrollY = scrollY;
          return false;
        }
        if (scrollY !== window.__lastSlowScrollY) {
          window.__slowScrollStableFrames = 0;
          window.__lastSlowScrollY = scrollY;
          return false;
        }
        window.__slowScrollStableFrames += 1;
        return window.__slowScrollStableFrames >= 2;
      }, index + 1, { timeout: 15_000 });
      const position = await page.evaluate(() => scrollY);
      assert.ok(position >= previousPosition + 2, `慢滚时页面应连续向下移动：${previousPosition} → ${position}`);
      previousPosition = position;
    }
    await page.mouse.wheel(0, 220);
    await page.waitForFunction((top) => Math.abs(scrollY - top) <= 2 &&
      !document.documentElement.classList.contains("lenis-scrolling"), articleStart + 400);

    await page.evaluate(() => {
      const transition = document.querySelector(".particle-transition");
      window.scrollTo({ top: transition.getBoundingClientRect().top + scrollY - 0.5 * innerHeight, behavior: "instant" });
    });
    await page.waitForFunction(() => {
      const transition = document.querySelector(".particle-transition");
      return !document.documentElement.classList.contains("lenis-scrolling") &&
        Math.abs(transition.getBoundingClientRect().top - 0.5 * innerHeight) <= 1;
    });
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 12);
    await page.waitForFunction(() => {
      const transition = document.querySelector(".particle-transition");
      const copy = transition.querySelector(".particle-transition__copy");
      const media = transition.querySelector(".particle-transition__media");
      return !document.documentElement.classList.contains("lenis-scrolling") &&
        Math.abs(transition.getBoundingClientRect().top + 0.5 * innerHeight) <= 1 &&
        getComputedStyle(copy).opacity === "1" && getComputedStyle(media).opacity === "1" && !media.dataset.expanded;
    }, null, { timeout: 8_000 });

    await page.mouse.wheel(0, -12);
    await page.waitForFunction(() => {
      const transition = document.querySelector(".particle-transition");
      const articles = document.querySelector(".article-showcase");
      const lastArticle = articles.querySelector(".article-showcase__item:last-child");
      return !document.documentElement.classList.contains("lenis-scrolling") &&
        Math.abs(transition.getBoundingClientRect().top - 0.5 * innerHeight) <= 1 &&
        getComputedStyle(transition.querySelector(".particle-transition__copy")).opacity === "0" &&
        getComputedStyle(articles.querySelector(".article-showcase__list")).opacity === "1" &&
        lastArticle.dataset.current === "true";
    }, null, { timeout: 8_000 });
  } finally {
    await context.close();
    for (const { id, featuredRank } of previousRanks) {
      await prisma.article.update({ where: { id }, data: { featuredRank } });
    }
    await stopServer();
    await startServer();
  }
});

test("首页过渡区胶囊视频在桌面与移动端随滚动铺满全屏并显示左下角文案", { timeout: 120_000 }, async () => {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await desktop.newPage();
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-particle-transition")?.dataset.mediaReady === "true",
      null,
      { timeout: 30_000 },
    );

    assert.equal(await page.locator(".particle-transition__copy p").count(), 0);
    assert.equal(await page.locator(".particle-transition__media a, .particle-transition__media button").count(), 0);

    const metrics = await page.evaluate(() => {
      const section = document.querySelector(".home-particle-transition");
      const pin = document.querySelector(".particle-transition__pin");
      const top = section.getBoundingClientRect().top + window.scrollY;
      const travel = section.offsetHeight - pin.offsetHeight;
      return { top, travel };
    });
    assert.ok(metrics.travel > 400, `过渡区应保留足够滚动展开行程：${metrics.travel}`);

    await page.evaluate((top) => window.scrollTo({ top: top + 0.2 * innerHeight, behavior: "instant" }), metrics.top);
    await page.waitForFunction(() => {
      const copy = document.querySelector(".particle-transition__copy");
      const media = document.querySelector(".particle-transition__media");
      const opacity = Number(getComputedStyle(copy).opacity);
      return opacity > 0 && opacity < 1 && opacity === Number(getComputedStyle(media).opacity);
    });

    await page.evaluate((top) => window.scrollTo({ top: top + 0.5 * innerHeight, behavior: "instant" }), metrics.top);
    const alignment = await page.evaluate(() => {
      const center = (selector) => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return {
        capsule: center(".particle-transition__capsule"),
        lead: center(".particle-transition__lead > span"),
        headline: center("#home-particle-transition-title"),
      };
    });
    assert.ok(Math.abs(alignment.capsule - alignment.lead) <= 1, JSON.stringify(alignment));
    assert.ok(Math.abs(alignment.headline - 400) <= 1, JSON.stringify(alignment));

    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
    await page.waitForFunction(() => {
      const capsule = document.querySelector(".particle-transition__capsule")?.getBoundingClientRect();
      const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
      return capsule && media && Math.abs(capsule.width - media.width) <= 4 && Math.abs(capsule.height - media.height) <= 4;
    }, null, { timeout: 10_000 });

    const initialState = await page.evaluate(() => {
      const video = document.querySelector(".particle-transition__video");
      const sources = Array.from(video?.querySelectorAll("source") ?? []).map((el) => el.getAttribute("src"));
      const headline = document.querySelector("#home-particle-transition-title");
      const caption = document.querySelector(".particle-transition__caption");
      return {
        sources,
        poster: video?.getAttribute("poster"),
        headlineOpacity: Number(getComputedStyle(headline).opacity),
        captionOpacity: Number(getComputedStyle(caption).opacity),
      };
    });
    assert.deepEqual(initialState.sources, ["/videos/showreel.av1.mp4", "/videos/showreel.mp4"]);
    assert.equal(initialState.poster, "/videos/showreel-poster.jpg");
    assert.ok(initialState.headlineOpacity > 0.9);
    assert.equal(initialState.captionOpacity, 0);

    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top + metrics.travel * 0.85);
    await page.waitForFunction(() => {
      const media = document.querySelector(".particle-transition__media");
      const video = document.querySelector(".particle-transition__video");
      const caption = document.querySelector(".particle-transition__caption");
      const rect = media?.getBoundingClientRect();
      return (
        media?.dataset.expanded === "true" &&
        rect &&
        rect.width >= 1278 &&
        rect.height >= 798 &&
        video &&
        video.readyState >= 2 &&
        !video.paused &&
        video.videoWidth === 1920 &&
        Number(getComputedStyle(caption).opacity) > 0.95
      );
    }, null, { timeout: 10_000 });

    const expandedState = await page.evaluate(() => {
      const media = document.querySelector(".particle-transition__media");
      const video = document.querySelector(".particle-transition__video");
      const headline = document.querySelector("#home-particle-transition-title");
      const caption = document.querySelector(".particle-transition__caption");
      const captionRect = caption.getBoundingClientRect();
      return {
        currentSrc: video?.currentSrc ?? "",
        borderRadius: getComputedStyle(media).borderRadius,
        headlineOpacity: Number(getComputedStyle(headline).opacity),
        captionText: caption.textContent,
        captionX: captionRect.x,
        captionY: captionRect.y,
      };
    });
    assert.match(expandedState.currentSrc, /\/videos\/showreel(\.av1)?\.mp4$/);
    assert.equal(expandedState.borderRadius, "0px");
    assert.equal(expandedState.headlineOpacity, 0);
    assert.equal(expandedState.captionText, "用设计理清体验，用代码完成落地。");
    assert.ok(expandedState.captionX < 120 && expandedState.captionY > 560);

    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
    await page.waitForFunction(
      () => !document.querySelector(".particle-transition__media")?.dataset.expanded,
      null,
      { timeout: 10_000 },
    );
    const capsuleButton = page.getByRole("button", { name: "展开观看展示视频" });
    await capsuleButton.focus();
    const focusStyle = await capsuleButton.evaluate((button) => getComputedStyle(button.parentElement).outlineStyle);
    assert.equal(focusStyle, "solid");
    await capsuleButton.press("Enter");
    await page.waitForFunction(() => {
      const media = document.querySelector(".particle-transition__media");
      const caption = document.querySelector(".particle-transition__caption");
      const rect = media?.getBoundingClientRect();
      return rect && rect.width >= 1278 && Number(getComputedStyle(caption).opacity) > 0.95;
    }, null, { timeout: 15_000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => {
      const video = document.querySelector(".particle-transition__video");
      return video?.controls && video.paused &&
        !document.querySelector(".particle-transition__media")?.dataset.expanded;
    });
  } finally {
    await desktop.close();
  }

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await mobile.newPage();
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-particle-transition")?.dataset.mediaReady === "true",
      null,
      { timeout: 30_000 },
    );
    const metrics = await page.evaluate(() => {
      const section = document.querySelector(".home-particle-transition");
      const pin = document.querySelector(".particle-transition__pin");
      return {
        top: section.getBoundingClientRect().top + window.scrollY,
        travel: section.offsetHeight - pin.offsetHeight,
      };
    });
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top);
    await page.waitForFunction(() => {
      const capsule = document.querySelector(".particle-transition__capsule")?.getBoundingClientRect();
      const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
      return capsule && media && Math.abs(capsule.width - media.width) <= 4;
    }, null, { timeout: 10_000 });

    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), metrics.top + metrics.travel * 0.85);
    await page.waitForFunction(() => {
      const media = document.querySelector(".particle-transition__media");
      const caption = document.querySelector(".particle-transition__caption");
      const rect = media?.getBoundingClientRect();
      return rect && rect.width >= 388 && rect.height >= 842 && getComputedStyle(media).borderRadius === "0px" && Number(getComputedStyle(caption).opacity) > 0.95;
    }, null, { timeout: 10_000 });
  } finally {
    await mobile.close();
  }

  const reduced = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  try {
    const page = await reduced.newPage();
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-particle-transition")?.dataset.mediaReady === "true",
      null,
      { timeout: 30_000 },
    );
    const reducedState = await page.evaluate(() => {
      const headline = document.querySelector("#home-particle-transition-title")?.getBoundingClientRect();
      const media = document.querySelector(".particle-transition__media")?.getBoundingClientRect();
      const video = document.querySelector(".particle-transition__video");
      const caption = document.querySelector(".particle-transition__caption");
      return {
        controls: video?.hasAttribute("controls"),
        captionOpacity: Number(getComputedStyle(caption).opacity),
        belowHeadline: Boolean(headline && media && media.y > headline.y),
      };
    });
    assert.equal(reducedState.controls, true);
    assert.equal(reducedState.captionOpacity, 1);
    assert.equal(reducedState.belowHeadline, true);
  } finally {
    await reduced.close();
  }
});

// CI 无 GPU 软渲染单帧与三次截图耗时较长，预留足够超时避免级联污染后续用例。
test("桌面角色随指针移动并在指针离开后回到自然姿态", { timeout: 90_000 }, async () => {
  // shortcut: SwiftShader 下以 1/8 DPR 检查点云，像素差按 64 倍映射回原阈值；CI 有 GPU 加速后恢复 DPR 1。
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.125 });
  const page = await context.newPage();

  try {
    await preserveCanvasPixels(page);
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 15_000 },
    );
    const canvas = page.locator(".home-character__canvas canvas");
    await canvas.waitFor({ state: "attached", timeout: 15_000 });
    await page.waitForTimeout(800);
    const natural = await readCanvasPixels(canvas);

    await page.mouse.move(850, 220);
    await page.waitForTimeout(350);
    const following = await readCanvasPixels(canvas);
    assert.ok(!following.equals(natural), "指针移动应改变角色绘制结果");

    await page.mouse.move(0, 0);
    await page.waitForTimeout(1_200);
    const returned = await readCanvasPixels(canvas);
    assert.ok(!returned.equals(following), "指针离开后角色应开始回到自然姿态");
  } finally {
    await context.close();
  }
});

test("桌面角色只在进入流程区后切换对应阶段姿态", { timeout: 180_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.125 });
  const page = await context.newPage();

  try {
    await preserveCanvasPixels(page);
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 15_000 },
    );
    await page.locator(".home-process").waitFor({ state: "attached", timeout: 15_000 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(1_000);
    const processTop = await page.locator(".home-process").evaluate(
      (element) => element.getBoundingClientRect().top + scrollY,
    );
    const canvas = page.locator(".home-character__canvas canvas");
    await canvas.waitFor({ state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      document.querySelector(".home-process")?.removeAttribute("data-home-motion");
      window.dispatchEvent(new Event("scroll"));
    });
    // 软渲染下 bloom + 弹簧从 mouse.move(0, 0) 稳定需要额外帧，先等画布静止再测流程区边界。
    let heroPose = await readCanvasPixels(canvas);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await page.waitForTimeout(500);
      const settled = await readCanvasPixels(canvas);
      if (countChangedPixels(heroPose, settled) < 4_000) {
        heroPose = settled;
        break;
      }
      heroPose = settled;
    }

    await page.evaluate(() => {
      document.querySelector(".home-process")?.setAttribute("data-home-motion", "process");
      window.dispatchEvent(new Event("scroll"));
    });
    await page.waitForTimeout(1_000);
    const beforeProcess = await readCanvasPixels(canvas);
    const earlyMovement = countChangedPixels(heroPose, beforeProcess);
    assert.ok(earlyMovement < 10_000, `流程区尚未进入视口时姿态不应切换，像素变化 ${earlyMovement} (top=${processTop})`);

    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), processTop + 300);
    await page.waitForTimeout(1_000);
    const inProcess = await readCanvasPixels(canvas);
    const stageMovement = countChangedPixels(heroPose, inProcess);
    assert.ok(stageMovement > 10_000, `进入流程区后角色应切换到该阶段姿态，像素变化 ${stageMovement}`);
  } finally {
    await context.close();
  }
});

test("不支持的界面语言返回 HTTP 404", async () => {
  const response = await fetch(`${origin}/fr`, { redirect: "manual" });
  assert.equal(response.status, 404);
});

test("公开首页不提供访客登录入口或提示", async () => {
  const response = await fetch(`${origin}/zh`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.doesNotMatch(html, /使用 Google 登录|关闭登录提示|继续匿名浏览/);
});

test("未配置 Google OAuth 时登录状态按匿名返回", async () => {
  const response = await fetch(`${origin}/api/auth/get-session`);

  assert.equal(response.status, 200);
  assert.equal(await response.json(), null);
});

test("未配置 Google OAuth 时登录失败不会中断匿名浏览", async () => {
  const response = await fetch(`${origin}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "google", callbackURL: `${origin}/zh` }),
  });

  assert.equal(response.status, 503);
  const home = await fetch(`${origin}/zh`);
  assert.equal(home.status, 200);
});

test("未登录访问后台会被引导到站长登录入口", async () => {
  const response = await fetch(`${origin}/admin`, { redirect: "manual" });
  const destination = new URL(response.headers.get("location"), origin);

  assert.equal(response.status, 307);
  assert.equal(destination.pathname, "/admin-login");
});

test("有内容的列表入口定位后不揭开页脚", { timeout: 60_000 }, async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      for (const [path, label, target] of [["articles", "全部文章", "#articles-index-title"], ["projects", "浏览所有作品", "#works-grid"]]) {
        await page.goto(`${origin}/zh/${path}`);
        await page.getByRole("link", { name: label, exact: true }).first().click();
        await page.waitForURL(new RegExp(`${target}$`));
        assert.ok(await page.locator(target).isVisible());
        assert.ok(await page.locator(".public-content").evaluate((content) => content.getBoundingClientRect().bottom >= innerHeight - 1));
      }
    } finally {
      await context.close();
    }
  }
});

test("作品为空时首屏入口仍可通过键盘到达内容区，页脚位于首屏之外", { timeout: 120_000 }, async () => {
  const published = await prisma.project.findMany({ where: { status: "PUBLISHED" }, select: { id: true } });
  try {
    await prisma.project.updateMany({ where: { status: "PUBLISHED" }, data: { status: "WITHDRAWN" } });
    await stopServer();
    await startServer();
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        await page.goto(`${origin}/zh/projects`);
        const link = page.getByRole("link", { name: "浏览所有作品" });
        await link.focus();
        await page.keyboard.press("Enter");
        await page.waitForURL(/#works-grid$/);
        assert.match(await page.locator("#works-grid").innerText(), /作品还在整理\s+新的作品整理完成后会在这里出现。/);
        const position = await page.locator(".public-content").evaluate((content) => ({ bottom: content.getBoundingClientRect().bottom, height: innerHeight, target: document.querySelector("#works-grid").getBoundingClientRect().top }));
        assert.ok(position.bottom >= position.height - 1, `跳转后不应露出页脚：${JSON.stringify(position)}`);
        await page.evaluate(() => window.scrollTo(0, 0));
        assert.ok(await page.locator("footer").first().evaluate((footer) => footer.getBoundingClientRect().top >= window.innerHeight));
      } finally {
        await context.close();
      }
    }
  } finally {
    await prisma.project.updateMany({ where: { id: { in: published.map(({ id }) => id) } }, data: { status: "PUBLISHED" } });
    await stopServer();
    await startServer();
  }
});

test("作品列表等待数据时展示骨架屏，释放后显示作品", { timeout: 120_000 }, async () => {
  await stopServer();
  await startServer();
  let unlock;
  let locked;
  const ready = new Promise((resolve) => { locked = resolve; });
  const release = new Promise((resolve) => { unlock = resolve; });
  const transaction = prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('LOCK TABLE "Project" IN ACCESS EXCLUSIVE MODE');
    locked();
    await release;
  }, { timeout: 60_000 });
  await ready;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/zh/projects`, { waitUntil: "commit" });
    await page.getByLabel("正在加载作品").waitFor({ timeout: 20_000 });
    unlock();
    await transaction;
    await page.getByText("测试内链作品").first().waitFor({ timeout: 20_000 });
  } finally {
    unlock();
    await transaction;
    await context.close();
  }
});

test("作品读取失败时可在内容区重试并恢复列表", { timeout: 120_000 }, async () => {
  await stopServer();
  await startServer();
  const context = await browser.newContext({ reducedMotion: "reduce" });
  try {
    await prisma.$executeRawUnsafe('ALTER TABLE "Project" RENAME TO "Project_unavailable"');
    const page = await context.newPage();
    await page.goto(`${origin}/zh/projects`);
    await page.getByText("作品加载失败，请重试。").waitFor({ timeout: 15_000 });
    assert.equal(await page.getByRole("link", { name: "浏览所有作品" }).getAttribute("href"), "#works-grid");
    await prisma.$executeRawUnsafe('ALTER TABLE "Project_unavailable" RENAME TO "Project"');
    await page.getByRole("button", { name: "重试" }).click();
    await page.getByText("测试内链作品").first().waitFor({ timeout: 30_000 });
  } finally {
    await prisma.$executeRawUnsafe('ALTER TABLE IF EXISTS "Project_unavailable" RENAME TO "Project"');
    await context.close();
    await stopServer();
    await startServer();
  }
});

test("作品列表区分站内详情与外部页面，并按首次发布时间倒序展示", async () => {
  const { response, html } = await renderHtmlWhenVisible("/zh/projects", "测试内链作品");

  assert.equal(response.status(), 200, `作品列表失败：${response.status()}\n${html.slice(0, 1000)}\n${serverOutput.slice(-4000)}`);
  assert.match(html, /href="\/zh\/projects\/http-internal"/);
  assert.match(html, /href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
  assert.match(html, /查看项目详情/);
  assert.match(html, /外部网站/);
  assert.match(html, /精选有效外链作品/);
  assert.ok(html.indexOf("精选有效外链作品") < html.indexOf("测试内链作品"));
  assert.match(html, /<nav\b[\s\S]*?href="\/zh\/projects"/);

  const englishResult = await renderHtmlWhenVisible("/en/projects", "Works");
  assert.equal(englishResult.response.status(), 200);
  assert.match(englishResult.html, /<h1[^>]*>Works<\/h1>/);
  assert.match(englishResult.html, /View project details/);
  assert.match(englishResult.html, /External site \(opens in a new tab\)/);
});

test("历史空 slug 文章与无效作品目标不生成公开死链", async () => {
  const originalRanks = await prisma.project.findMany({ where: { featuredRank: { not: null } }, select: { id: true, featuredRank: true } });
  let didRestart = false;
  try {
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    for (const [id, featuredRank] of [
      ["http-project-invalid-external", 1],
      ["http-project-no-date", 2],
      ["http-project-empty-slug", 3],
      ["http-project-invalid-slug", 4],
      ["http-project-featured-valid", 5],
    ]) {
      await prisma.project.update({ where: { id }, data: { featuredRank } });
    }
    await stopServer();
    await startServer();
    didRestart = true;
    const articleResult = await renderHtmlWhenVisible("/zh/articles", "AI 技术文章");
    const projectsResult = await renderHtmlWhenVisible("/zh/projects", "精选有效外链作品");
    const homeResult = await renderHtmlWhenVisible("/zh", "精选有效外链作品");
    const { response: articleResponse, html: articlesHtml } = articleResult;
    const { response: projectsResponse, html: projectsHtml } = projectsResult;
    const { response: homeResponse, html: homeHtml } = homeResult;
    assert.equal(articleResponse.status(), 200);
    assert.doesNotMatch(articlesHtml, /空地址历史文章|空地址标签|历史非法 slug 文章|非法 slug 标签/);
    const invalidArticleSearchPage = await browser.newPage();
    try {
      const searchResponse = await invalidArticleSearchPage.goto(
        `${origin}/zh/articles?q=${encodeURIComponent("历史非法")}`,
      );
      await invalidArticleSearchPage.waitForFunction(() => {
        const main = document.querySelector("main.articles-index");
        return main && !main.hasAttribute("aria-busy");
      }, null, { timeout: 30_000 });
      assert.equal(searchResponse.status(), 200);
      assert.doesNotMatch(await invalidArticleSearchPage.content(), /历史非法 slug 文章/);
    } finally {
      await invalidArticleSearchPage.close();
    }
    const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
    assert.doesNotMatch(sitemap, /ego\/invalid|http-article-invalid-slug/);
    assert.equal(projectsResponse.status(), 200);
    assert.equal(homeResponse.status(), 200);
    assert.doesNotMatch(projectsHtml, /无效外链作品|缺发布时间外链|空地址站内作品|非法 slug 站内作品/);
    assert.doesNotMatch(projectsHtml, /href="http:ego-missing-route"|href="\/ego-missing-route"|href="\/zh\/projects\/ego\/invalid"/);
    assert.match(projectsHtml, /href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
    assert.doesNotMatch(homeHtml, /href="http:ego-missing-route"|href="\/ego-missing-route"|href="\/zh\/ego-missing-route"|href="\/zh\/projects\/ego\/invalid"|非法 slug 站内作品|历史非法 slug 文章/);
    assert.match(homeHtml, /href="https:\/\/ego-valid\.example\/path"[^>]*target="_blank"/);
  } finally {
    await prisma.project.updateMany({ where: { featuredRank: { not: null } }, data: { featuredRank: null } });
    for (const row of originalRanks) await prisma.project.update({ where: { id: row.id }, data: { featuredRank: row.featuredRank } });
    if (didRestart) {
      await stopServer();
      await startServer();
    }
  }
});

test("站内作品详情呈现 Markdown 和已配置的外部访问入口", async () => {
  const response = await fetch(`${origin}/zh/projects/http-internal`);
  const html = await response.text();

  assert.equal(response.status, 200, `站内详情失败：${response.status}\n${html.slice(0, 1000)}\n${serverOutput.slice(-4000)}`);
  assert.match(html, /<h1[^>]*>测试内链作品<\/h1>/);
  assert.match(html, /<h2[^>]*>项目背景<\/h2>/);
  assert.match(html, /这是通过 HTTP 验证的项目正文。/);
  assert.match(html, /href="https:\/\/trace\.example"[^>]*target="_blank"/);

  const englishResponse = await fetch(`${origin}/en/projects/http-internal`);
  const englishHtml = await englishResponse.text();
  assert.equal(englishResponse.status, 200);
  assert.match(englishHtml, /<html[^>]*lang="en"/);
  assert.match(englishHtml, /Visit project/);
  assert.match(englishHtml, /<article[^>]*lang="zh"/);
});

test("无效、草稿、撤下和外链作品的站内详情均返回 HTTP 404", async () => {
  for (const slug of ["missing-project", "side-project", "http-withdrawn", "personal-website"]) {
    const response = await fetch(`${origin}/zh/projects/${slug}`);
    assert.equal(response.status, 404, `${slug} 应返回 HTTP 404；收到 ${response.status}\n${serverOutput.slice(-4000)}`);
  }
});

test("角色首帧前保留静态图与首页入口，首帧渲染后再显示点云", { timeout: 60_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  let continueAsset;
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await page.route("**/models/custom/person.bin", async (route) => {
    await new Promise((resolve) => (continueAsset = resolve));
    await route.continue();
  });
  try {
    const requested = page.waitForRequest(
      (request) => request.url().endsWith("/models/custom/person.bin"),
      { timeout: 15_000 },
    );
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "loading",
      null,
      { timeout: 15_000 },
    );
    try {
      await requested;
    } catch (error) {
      const stage = await page.locator(".home-hero__character").getAttribute("data-character-stage");
      throw new Error(`${error.message}\n阶段：${stage}\n浏览器错误：\n${browserErrors.join("\n")}`);
    }
    assert.equal(await page.locator(".home-hero__character img").isVisible(), true);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);

    continueAsset();
    try {
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
        null,
        { timeout: 15_000 },
      );
    } catch (error) {
      throw new Error(`${error.message}\n浏览器错误：\n${browserErrors.join("\n")}`);
    }
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "0");
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
  } finally {
    continueAsset?.();
    await context.close();
  }
});

test("减少动态效果时跳过点云，设置变化时恢复静态图并按偏好重启", { timeout: 90_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  let pointRequests = 0;
  await page.route("**/models/custom/person.bin", (route) => {
    pointRequests += 1;
    return route.continue();
  });
  await observeWebglEvents(page);

  try {
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "static-fallback" &&
        !document.querySelector(".home-character__canvas"),
      null,
      { timeout: 15_000 },
    );
    assert.equal(await page.locator(".home-hero__character").getAttribute("data-character-stage"), "static-fallback");
    assert.equal(await page.locator(".home-character__canvas").count(), 0);
    assert.equal(pointRequests, 0);
    assert.equal(await page.locator(".home-hero__character img").isVisible(), true);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 15_000 },
    );
    assert.ok(pointRequests > 0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    try {
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "static-fallback",
        null,
        { timeout: 15_000 },
      );
    } catch (error) {
      const diagnostics = await webglDiagnostics(page);
      throw new Error(`${error.message}\n切回减少动态效果后的浏览器状态：${JSON.stringify(diagnostics)}`);
    }
    assert.equal(await page.locator(".home-character__canvas").count(), 0);
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "1");
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
  } finally {
    await context.close();
  }
});

test("手机启用减少动态效果时使用手机静态图且首屏入口可见", { smoke: true, timeout: 45_000 }, async () => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();

  try {
    await page.goto(`${origin}/zh`);
    await page.waitForTimeout(250);
    const source = await page.locator(".home-hero__character img").evaluate((image) => image.currentSrc);
    assert.equal(new URL(source).pathname, "/images/character/static-mobile.webp");
    assert.equal(await page.locator(".home-hero__character img").isVisible(), true);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
    await page.locator(".home-hero__secondary").waitFor({ state: "visible", timeout: 5_000 });
    assert.equal(await page.locator(".home-hero__secondary").isVisible(), true);
    assert.equal(await page.locator(".home-character__canvas").count(), 0);
  } finally {
    await context.close();
  }
});

test("点云资源失败时可重试，刷新后仍能重新请求", { timeout: 90_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  let pointRequests = 0;
  await observeWebglEvents(page);
  await page.route("**/models/custom/person.bin", (route) => {
    pointRequests += 1;
    if (pointRequests === 1) return route.fulfill({ status: 500, body: "unavailable" });
    return route.continue();
  });

  try {
    const failedRequest = page.waitForRequest(
      (request) => request.url().endsWith("/models/custom/person.bin"),
      { timeout: 15_000 },
    );
    await page.goto(`${origin}/zh`);
    await failedRequest;
    await page.waitForFunction(() =>
      document.querySelector(".home-hero__character")?.dataset.characterStage === "static-fallback" &&
        !document.querySelector(".home-character__canvas"),
      null,
      { timeout: 10_000 },
    );
    assert.equal(pointRequests, 1);
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "1");
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);

    const retryButton = page.getByRole("button", { name: "重试 3D" });
    await retryButton.focus();
    assert.equal(await retryButton.evaluate((button) => getComputedStyle(button).position), "fixed");
    assert.equal(await retryButton.evaluate((button) => getComputedStyle(button).outlineStyle), "solid");
    await retryButton.click();
    try {
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
        null,
        { timeout: 30_000 },
      );
    } catch (error) {
      throw new Error(`${error.message}\n请求次数：${pointRequests}\nWebGL 诊断：${JSON.stringify(await webglDiagnostics(page))}`);
    }
    assert.equal(pointRequests, 2);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered", null, { timeout: 30_000 });
    assert.equal(pointRequests, 3);
  } finally {
    await context.close();
  }
});

test("八秒后仍保持静态图，资源到达后无需刷新即可绘制", { timeout: 90_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  let pointRequests = 0;
  let releaseFirstRequest;
  let firstRequestFinished;
  const firstRequestDone = new Promise((resolve) => (firstRequestFinished = resolve));
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await observeWebglEvents(page);
  await page.route("**/models/custom/person.bin", async (route) => {
    pointRequests += 1;
    if (pointRequests === 1) {
      await new Promise((resolve) => (releaseFirstRequest = resolve));
      try {
        await route.continue();
      } catch {} finally {
        firstRequestFinished();
      }
      return;
    }
    return route.continue();
  });

  try {
    const requested = page.waitForRequest(
      (request) => request.url().endsWith("/models/custom/person.bin"),
      { timeout: 15_000 },
    );
    await page.goto(`${origin}/zh`);
    await requested;
    try {
      await page.waitForTimeout(8_500);
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "loading" &&
          !!document.querySelector(".home-character__canvas"),
        null,
        { timeout: 2_000 },
      );
    } catch (error) {
      const details = await page.evaluate(() => ({
        stage: document.querySelector(".home-hero__character")?.getAttribute("data-character-stage"),
        canvas: document.querySelectorAll(".home-character__canvas").length,
        visibility: document.visibilityState,
      }));
      throw new Error(`${error.message}\n${JSON.stringify(details)}`);
    }
    assert.equal(pointRequests, 1);
    assert.equal(await page.locator(".home-hero__character").getAttribute("data-character-slow"), "true");
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "1");
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);

    releaseFirstRequest?.();
    await firstRequestDone;
    try {
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
        null,
        { timeout: 30_000 },
      );
    } catch (error) {
      throw new Error(`${error.message}\n请求次数：${pointRequests}\n浏览器错误：${JSON.stringify(browserErrors)}\nWebGL 诊断：${JSON.stringify(await webglDiagnostics(page))}`);
    }
    assert.equal(pointRequests, 1);
  } finally {
    releaseFirstRequest?.();
    await context.close();
  }
});

test("超过最终等待预算后显示重试并停止加载", { timeout: 65_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  let release;
  await page.route("**/models/custom/person.bin", async (route) => {
    await new Promise((resolve) => { release = resolve; });
    await route.abort().catch(() => {});
  });
  try {
    await page.goto(`${origin}/en`);
    await page.getByRole("button", { name: "Retry 3D" }).waitFor({ state: "visible", timeout: 40_000 });
    assert.equal(await page.locator(".home-hero__character").getAttribute("data-character-stage"), "static-fallback");
    assert.equal(await page.locator(".home-character__canvas").count(), 0);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
  } finally {
    release?.();
    await context.close();
  }
});

test("浏览器不支持 WebGL 时保留静态角色图和首页入口", { timeout: 45_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, "webglAttempts", { value: 0, writable: true });
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "webgl2" || type === "webgl" || type === "experimental-webgl") {
        window.webglAttempts += 1;
        return null;
      }
      return original.call(this, type, ...args);
    };
  });

  try {
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(() => window.webglAttempts > 0, null, { timeout: 5_000 });
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "static-fallback" &&
        !document.querySelector(".home-character__canvas"),
      null,
      { timeout: 5_000 },
    );
    assert.equal(await page.locator(".home-hero__character img").isVisible(), true);
    assert.match(await page.locator(".hero__title").evaluate((title) => getComputedStyle(title).maskImage), /radial-gradient/);
    await page.locator(".home-hero__primary:visible").waitFor({ state: "visible" });
  } finally {
    await context.close();
  }
});

test("WebGL 着色器精度查询返回空值时安静回退并可重试", { timeout: 30_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.precisionQueries = 0;
    WebGL2RenderingContext.prototype.getShaderPrecisionFormat = function () {
      window.precisionQueries += 1;
      return null;
    };
  });

  try {
    await page.goto(`${origin}/en`);
    const retry = page.getByRole("button", { name: "Retry 3D" });
    await retry.waitFor();
    assert.equal(await page.locator(".home-hero__character").getAttribute("data-character-stage"), "static-fallback");
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "1");
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
    const queries = await page.evaluate(() => window.precisionQueries);
    assert.ok(queries > 0);
    const content = page.locator(".hero__content");
    const initialTop = await content.evaluate((element) => element.getBoundingClientRect().top);
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.45));
    await page.waitForFunction(() => window.scrollY > 0 && Number(getComputedStyle(document.querySelector(".hero__content")).opacity) < 0.8);
    assert.ok(Math.abs(await content.evaluate((element) => element.getBoundingClientRect().top) - initialTop) < 2);
    await page.evaluate(() => window.scrollTo(0, window.innerHeight));
    await content.waitFor({ state: "hidden" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await content.waitFor({ state: "visible" });
    await retry.click();
    await page.waitForFunction((previous) => window.precisionQueries > previous, queries);
    await retry.waitFor();
    assert.deepEqual(errors.filter((message) => /WebGLRenderer|getShaderPrecisionFormat|precision/i.test(message)), []);
  } finally {
    await context.close();
  }
});

test("WebGL 画布无法合成时保留静态人物和首页入口", { timeout: 30_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
      if (source instanceof HTMLCanvasElement && source.closest(".home-character__canvas")) return;
      return original.call(this, source, ...args);
    };
  });

  try {
    await page.goto(`${origin}/en`);
    await page.getByRole("button", { name: "Retry 3D" }).waitFor({ timeout: 10_000 });
    assert.equal(await page.locator(".home-hero__character").getAttribute("data-character-stage"), "static-fallback");
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "1");
    assert.equal(await page.locator(".home-character__canvas").count(), 0);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
  } finally {
    await context.close();
  }
});

test("实际绘制出现错误时立即回到静态角色图", { timeout: 45_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, "renderErrorAttempts", { value: 0, writable: true });
    const prototype = WebGL2RenderingContext.prototype;
    const original = prototype.drawElementsInstanced;
    prototype.drawElementsInstanced = function (...args) {
      if (window.renderErrorAttempts === 0) {
        window.renderErrorAttempts += 1;
        throw new Error("simulated drawing failure");
      }
      return original.apply(this, args);
    };
  });

  try {
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(() => window.renderErrorAttempts > 0, null, { timeout: 15_000 });
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "static-fallback" &&
        !document.querySelector(".home-character__canvas"),
      null,
      { timeout: 5_000 },
    );
    assert.equal(await page.locator(".home-hero__character img").isVisible(), true);
    assert.equal(await page.locator(".home-hero__primary").isVisible(), true);
  } finally {
    await context.close();
  }
});

test("缺少浮点颜色缓冲扩展时仍绘制点云", { timeout: 45_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(window, "floatExtensionQueries", { value: 0, writable: true });
    for (const Constructor of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
      if (!Constructor) continue;
      const original = Constructor.prototype.getExtension;
      Constructor.prototype.getExtension = function (name) {
        if (name === "EXT_color_buffer_float") {
          window.floatExtensionQueries += 1;
          return null;
        }
        return original.call(this, name);
      };
    }
  });

  try {
    await page.goto(`${origin}/zh`);
    await page.waitForFunction(
      () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
      null,
      { timeout: 15_000 },
    );
    assert.ok(await page.evaluate(() => window.floatExtensionQueries > 0));
    assert.equal(await page.locator(".home-hero__character img").evaluate((image) => getComputedStyle(image).opacity), "0");
  } finally {
    await context.close();
  }
});

test("弱设备降到 DPR 1，缺失设备指标不会判为弱设备", { timeout: 60_000 }, async () => {
  for (const metrics of [
    { hardwareConcurrency: 4, deviceMemory: 8, weak: true },
    { hardwareConcurrency: 8, deviceMemory: 4, weak: true },
    { hardwareConcurrency: undefined, deviceMemory: undefined, weak: false },
  ]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.addInitScript((device) => {
      Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: device.hardwareConcurrency });
      Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: device.deviceMemory });
    }, metrics);

    try {
      await page.goto(`${origin}/zh`);
      await page.waitForFunction(
        () => document.querySelector(".home-hero__character")?.dataset.characterStage === "rendered",
        null,
        { timeout: 15_000 },
      );
      const ratio = await page.locator(".home-character__canvas canvas").evaluate(
        (canvas) => canvas.width / canvas.getBoundingClientRect().width,
      );
      if (metrics.weak) {
        assert.ok(Math.abs(ratio - 1) < 0.02, `预期弱设备 DPR 为 1，实际为 ${ratio}`);
      } else {
        const expected = await page.evaluate(() => Math.min(2, matchMedia("(max-width: 767px), (pointer: coarse)").matches ? 1.5 : 2));
        assert.ok(Math.abs(ratio - expected) < 0.02, `缺失指标按普通设备处理，预期 ${expected}，实际 ${ratio}`);
      }
    } finally {
      await context.close();
    }
  }
});

test("站长可以保存站点设置；无效或失败时保留输入并即时更新首页", async () => {
  const setting = {
    heroIntroduction: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
    heroIntroductionEn: "  为真实任务构建清晰、可靠的产品。\n保留第二行。  ",
    contactUrl: "mailto:hello@example.com",
    socialLinks: [
      { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
      { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
    ],
  };
  await prisma.siteSetting.upsert({ where: { id: 1 }, create: { id: 1, ...setting }, update: setting });
  const userId = `owner-${randomUUID()}`;
  const token = randomUUID();
  await prisma.user.create({
    data: {
      id: userId,
      name: "隔离测试站长",
      email: ownerEmail,
      emailVerified: true,
      sessions: {
        create: {
          id: `session-${randomUUID()}`,
          token,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });

  await stopServer();
  await startServer(true);
  const cookie = sessionCookie(token);
  const sessionResponse = await fetch(`${origin}/api/auth/get-session`, {
    headers: { cookie },
  });
  assert.equal(sessionResponse.status, 200);
  assert.equal((await sessionResponse.json()).user.email, ownerEmail);

  const adminResponse = await fetch(`${origin}/admin`, {
    headers: { cookie },
  });
  const adminHtml = await adminResponse.text();
  assert.equal(adminResponse.status, 200);
  assert.match(adminHtml, /首页设置/);
  const actionForm = getActionForm(adminHtml);

  const articlePageResponse = await fetch(`${origin}/admin/articles/new`, { headers: { cookie } });
  const articlePageHtml = await articlePageResponse.text();
  const articleActionForm = getProjectForm(articlePageHtml, (form) => form.includes('class="article-editor"'));
  const projectId = "http-internal";
  const projectsHtml = await (await fetch(`${origin}/admin/projects/${projectId}`, { headers: { cookie } })).text();
  const projectActionForm = getProjectForm(projectsHtml, (form) => form.includes('class="admin-project-form"'));

  const visitorId = `visitor-${randomUUID()}`;
  const visitorToken = randomUUID();
  await prisma.user.create({
    data: {
      id: visitorId,
      name: "隔离测试访客",
      email: "visitor@example.test",
      emailVerified: true,
      sessions: {
        create: {
          id: `session-${randomUUID()}`,
          token: visitorToken,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });

  try {
    const initialSetting = await prisma.siteSetting.findUnique({ where: { id: 1 } });
    const initialArticleCount = await prisma.article.count();
    const initialProject = await prisma.project.findUnique({ where: { id: projectId } });
    for (const [label, unauthorizedCookie] of [["匿名访客", undefined], ["非站长", sessionCookie(visitorToken)]]) {
      const settingsResult = await postSettings(actionForm({
        heroIntroduction: `未经授权的首页修改 ${label}`,
        contactUrl: "https://example.com/unauthorized",
        socialLinks: [],
      }), unauthorizedCookie);
      assert.ok([303, 307, 404].includes(settingsResult.status), `${label} 修改首页设置应被拒绝，收到 ${settingsResult.status}`);
      await settingsResult.arrayBuffer();
      assert.deepEqual(await prisma.siteSetting.findUnique({ where: { id: 1 } }), initialSetting);

      const articleResult = await submitProjectAction("/admin/articles/new", articleActionForm, {
        intent: "save",
        title: `未经授权的文章 ${label}`,
        excerpt: "这条提交内容完整且可保存。",
        bodyLanguage: "zh",
        body: "有效正文。",
        slug: `unauthorized-${label === "匿名访客" ? "anonymous" : "visitor"}`,
      }, unauthorizedCookie);
      assert.ok([303, 307, 404].includes(articleResult.status), `${label} 新建文章应被拒绝，收到 ${articleResult.status}`);
      await articleResult.arrayBuffer();
      assert.equal(await prisma.article.count(), initialArticleCount);

      const projectResult = await submitProjectAction(`/admin/projects/${projectId}`, projectActionForm, {
        id: projectId,
        slug: "http-internal",
        name: `未经授权的作品修改 ${label}`,
        description: "有效的作品简介。",
        type: "实验项目",
        cardTarget: "INTERNAL",
        url: "",
        coverImage: "",
        body: "## 正文\n\n有效作品正文。",
        contentLanguage: "zh",
      }, unauthorizedCookie);
      assert.ok([303, 307, 404].includes(projectResult.status), `${label} 修改作品应被拒绝，收到 ${projectResult.status}`);
      await projectResult.arrayBuffer();
      assert.deepEqual(await prisma.project.findUnique({ where: { id: projectId } }), initialProject);
    }
  } finally {
    await prisma.user.delete({ where: { id: visitorId } });
  }

  const articleContext = await browser.newContext();
  try {
    await articleContext.addCookies([{
      name: "better-auth.session_token",
      value: cookie.slice("better-auth.session_token=".length),
      url: origin,
    }]);
    const articlePage = await articleContext.newPage();
    await articlePage.goto(`${origin}/admin/articles/new`);
    await articlePage.locator("#article-slug").fill("freshly-entered-slug");
    await articlePage.getByRole("button", { name: "发布文章" }).click();
    const dialog = articlePage.getByRole("alertdialog");
    await dialog.getByText("确认首次发布到 /articles/freshly-entered-slug 吗？").waitFor();
    await dialog.getByRole("button", { name: "取消" }).click();

    const savedArticle = await prisma.article.create({
      data: {
        title: "保存前的测试文章",
        excerpt: "已发布文章的测试摘要。",
        body: "## 正文\n\n用于验证保存反馈。",
        bodyLanguage: "zh",
        slug: `article-save-${randomUUID()}`,
        status: "PUBLISHED",
        firstPublishedAt: new Date(),
      },
    });
    try {
      await articlePage.goto(`${origin}/admin/articles/${savedArticle.id}`);
      await articlePage.locator("#article-title").fill("保存后的测试文章");
      const save = articlePage.locator('button[name="intent"][value="save"]');
      await save.click();
      await articlePage.getByRole("alertdialog").getByRole("button", { name: "保存并立即公开" }).click();
      await articlePage.getByRole("status").filter({ hasText: "文章已保存。" }).waitFor();
      assert.equal(await save.isEnabled(), true);
      await articlePage.reload();
      assert.equal(await articlePage.locator("#article-title").inputValue(), "保存后的测试文章");
      assert.equal((await prisma.article.findUnique({ where: { id: savedArticle.id } })).status, "PUBLISHED");
    } finally {
      await prisma.article.delete({ where: { id: savedArticle.id } });
    }

    await articlePage.goto(`${origin}/admin`);
    const contactInput = articlePage.locator("#contact-url");
    await contactInput.fill("http://example.com/contact");
    await articlePage.getByRole("button", { name: "保存设置" }).click();
    await articlePage.getByText("请修正以下字段：主要联系入口。", { exact: true }).waitFor();
    await articlePage.waitForFunction(() => document.activeElement?.id === "contact-url");
    assert.equal(await contactInput.getAttribute("aria-invalid"), "true");
    await contactInput.fill("hello@example.com");
    const heroIntroductionEn = await articlePage.locator("#hero-introduction-en").inputValue();
    await articlePage.locator("#hero-introduction-en").fill("   ");
    await articlePage.getByRole("button", { name: "保存设置" }).click();
    await articlePage.getByText("请修正以下字段：Hero 英文介绍。", { exact: true }).waitFor();
    assert.equal(await articlePage.locator("#hero-introduction-en").getAttribute("aria-invalid"), "true");
    await articlePage.locator("#hero-introduction-en").fill(heroIntroductionEn);
    const firstIcon = articlePage.getByRole("combobox", { name: "第 1 条社交链接图标" });
    await firstIcon.click({ timeout: 5000 });
    await articlePage.getByRole("option", { name: "GitHub", exact: true }).click({ timeout: 5000 });
    assert.equal(await articlePage.getByLabel("第 1 条社交链接图标预览").count(), 1);
    await articlePage.getByRole("button", { name: "添加社交链接" }).click();
    await articlePage.getByRole("textbox", { name: "第 3 条社交链接名称" }).fill("X");
    await articlePage.getByRole("textbox", { name: "第 3 条社交链接 HTTPS 地址" }).fill("https://x.com/example");
    await articlePage.getByRole("combobox", { name: "第 3 条社交链接图标" }).click();
    await articlePage.getByRole("option", { name: "X", exact: true }).click();
    await articlePage.getByRole("button", { name: "添加社交链接" }).click();
    await articlePage.getByRole("textbox", { name: "第 4 条社交链接名称" }).fill("Google");
    await articlePage.getByRole("textbox", { name: "第 4 条社交链接 HTTPS 地址" }).fill("https://google.com");
    await articlePage.getByRole("combobox", { name: "第 4 条社交链接图标" }).click();
    await articlePage.getByRole("option", { name: "Google", exact: true }).click();
    await articlePage.getByRole("button", { name: "将第 4 条社交链接上移" }).click();
    await articlePage.locator("#hero-introduction").fill("联合保存的中文介绍");
    await articlePage.locator("#hero-introduction-en").fill("Introduction saved with brand icons");
    await articlePage.getByRole("button", { name: "保存设置" }).click();
    await articlePage.getByRole("status").filter({ hasText: "已保存" }).waitFor();
    await articlePage.reload();
    assert.deepEqual(await articlePage.locator('input[name="socialLinks"]').inputValue().then(JSON.parse), [
      { name: "GitHub", url: "https://github.com/lawson", icon: "github" },
      { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
      { name: "Google", url: "https://google.com", icon: "google" },
      { name: "X", url: "https://x.com/example", icon: "x" },
    ]);
    for (const locale of ["zh", "en"]) {
      await articlePage.goto(`${origin}/${locale}`);
      await articlePage.getByText(locale === "zh" ? "联合保存的中文介绍" : "Introduction saved with brand icons", { exact: true }).first().waitFor();
      await articlePage.waitForFunction(() => document.querySelectorAll(".public-footer__links a").length === 4);
      const links = articlePage.locator(".public-footer__links a");
      assert.deepEqual(await links.allTextContents(), ["GitHub", "个人主页", "Google", "X"]);
      const paths = [];
      for (const name of ["GitHub", "Google", "X"]) {
        const link = articlePage.locator(".public-footer__links").getByRole("link", { name, exact: true });
        assert.equal(await link.locator("svg").count(), 2);
        paths.push(await link.locator("svg").first().locator("path").getAttribute("d"));
      }
      assert.equal(new Set(paths).size, 3);
    }
  } finally {
    await articleContext.close();
  }

  for (const [zh, en] of [["", "English introduction"], ["中文介绍", "   "]]) {
    const response = await postSettings(actionForm({
      heroIntroduction: zh,
      heroIntroductionEn: en,
      contactUrl: "hello@example.com",
      socialLinks: [],
    }), cookie);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(body, /请修正以下字段/);
    assert.doesNotMatch(body, /已保存，首页内容已更新/);
  }

  const invalidResponse = await postSettings(
    actionForm({
      heroIntroduction: "无效保存时仍保留这段输入",
      contactUrl: "http://example.com/contact",
      socialLinks: [
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
      ],
    }),
    cookie,
  );
  const invalidBody = await invalidResponse.text();
  assert.equal(invalidResponse.status, 200, invalidBody.slice(0, 1_500));
  assert.match(invalidBody, /请输入有效的邮箱地址、mailto: 链接或 HTTPS 地址/);
  assert.match(invalidBody, /无效保存时仍保留这段输入/);
  assert.equal(
    (await prisma.siteSetting.findUnique({ where: { id: 1 } }))?.heroIntroduction?.replace(/\r\n/g, "\n"),
    "联合保存的中文介绍",
  );

  await prisma.$executeRawUnsafe(`
    CREATE FUNCTION reject_site_setting_write() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'isolated test save failure';
    END;
    $$
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER reject_site_setting_write
    BEFORE INSERT OR UPDATE ON "SiteSetting"
    FOR EACH ROW EXECUTE FUNCTION reject_site_setting_write()
  `);
  const failedSaveResponse = await postSettings(
    actionForm({
      heroIntroduction: "数据库失败时仍保留这段输入",
      contactUrl: "https://example.com/contact",
      socialLinks: [],
    }),
    cookie,
  );
  const failedSaveBody = await failedSaveResponse.text();
  assert.equal(failedSaveResponse.status, 200);
  assert.match(failedSaveBody, /保存失败，请稍后重试/);
  assert.match(failedSaveBody, /数据库失败时仍保留这段输入/);
  assert.equal(
    (await prisma.siteSetting.findUnique({ where: { id: 1 } }))?.heroIntroduction?.replace(/\r\n/g, "\n"),
    "联合保存的中文介绍",
  );
  await prisma.$executeRawUnsafe(`DROP TRIGGER reject_site_setting_write ON "SiteSetting"`);
  await prisma.$executeRawUnsafe("DROP FUNCTION reject_site_setting_write()");

  const savedResponse = await postSettings(
    actionForm({
      heroIntroduction: "保存后立即公开的介绍",
      heroIntroductionEn: "An independently saved introduction",
      contactUrl: "hello@example.com",
      socialLinks: [
        { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
        { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
      ],
    }),
    cookie,
  );
  const savedBody = await savedResponse.text();
  assert.equal(savedResponse.status, 200);
  assert.match(savedBody, /已保存，首页内容已更新/);

  const updated = await prisma.siteSetting.findUnique({ where: { id: 1 } });
  assert.equal(updated?.heroIntroduction, "保存后立即公开的介绍");
  assert.equal(updated?.contactUrl, "mailto:hello@example.com");
  assert.deepEqual(updated?.socialLinks, [
    { name: "个人主页", url: "https://example.com/lawson", icon: "link" },
    { name: "GitHub", url: "https://github.com/lawson", icon: "code" },
  ]);

  const publicResponse = await fetch(`${origin}/zh`);
  const publicHtml = await publicResponse.text();
  assert.equal(publicResponse.status, 200);
  assert.match(publicHtml, /保存后立即公开的介绍/);
  assert.doesNotMatch(publicHtml, /An independently saved introduction/);
  const englishHtml = await (await fetch(`${origin}/en`)).text();
  assert.match(englishHtml, /An independently saved introduction/);
  assert.doesNotMatch(englishHtml, /保存后立即公开的介绍/);
  assert.match(publicHtml, /href="mailto:hello@example\.com"/);
});

test("站长可保存不完整草稿、确认发布、撤下并按原地址重新发布", async (context) => {
  let owner = await prisma.user.findUnique({ where: { email: ownerEmail } });
  const createdOwner = !owner;
  if (!owner) {
    owner = await prisma.user.create({
      data: {
        id: `project-owner-${randomUUID()}`,
        name: "作品测试站长",
        email: ownerEmail,
        emailVerified: true,
      },
    });
  }
  const token = randomUUID();
  await prisma.session.create({
    data: {
      id: `project-session-${randomUUID()}`,
      token,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      userId: owner.id,
    },
  });
  context.after(async () => {
    await prisma.session.delete({ where: { token } });
    if (createdOwner) await prisma.user.delete({ where: { id: owner.id } });
  });

  await stopServer();
  await startServer(true);
  const cookie = sessionCookie(token);
  const adminResponse = await fetch(`${origin}/admin/projects`, { headers: { cookie } });
  const adminHtml = await adminResponse.text();
  assert.equal(adminResponse.status, 200);
  assert.match(adminHtml, /作品管理/);

  const newDraftForm = getProjectForm(await (await fetch(`${origin}/admin/projects/new`, { headers: { cookie } })).text(), (form) => form.includes('class="admin-project-form"'));
  const saveDraft = await submitProjectAction("/admin/projects/new", newDraftForm, {
    id: "",
    slug: "http-actions-draft",
    name: "HTTP 操作作品",
    description: "",
    type: "",
    cardTarget: "INTERNAL",
    url: "",
    coverImage: "",
    body: "",
    contentLanguage: "",
  }, cookie);
  assert.ok(saveDraft.status < 400, `保存草稿失败：${saveDraft.status} ${await saveDraft.text()}`);
  const draft = await prisma.project.findUnique({ where: { slug: "http-actions-draft" } });
  assert.ok(draft, "不完整作品应保存为草稿");
  assert.equal(draft.status, "DRAFT");
  const editorPath = `/admin/projects/${draft.id}`;
  assert.equal(new URL(saveDraft.headers.get("location"), origin).pathname, editorPath);

  const browserContext = await browser.newContext();
  context.after(() => browserContext.close());
  await browserContext.addCookies([{
    name: "better-auth.session_token",
    value: cookie.slice("better-auth.session_token=".length),
    url: origin,
  }]);
  const adminPage = await browserContext.newPage();
  await adminPage.goto(`${origin}/admin/projects`);
  await adminPage.getByRole("row").filter({ hasText: draft.slug }).getByRole("button", { name: "操作" }).click();
  await adminPage.getByRole("menuitem", { name: "编辑" }).click();
  await adminPage.waitForURL(`**${editorPath}`);
  await adminPage.getByRole("button", { name: "确认地址并发布" }).click();
  const publishDialog = adminPage.getByRole("alertdialog");
  await publishDialog.waitFor();
  assert.match(await publishDialog.innerText(), /http-actions-draft/);
  await adminPage.keyboard.press("Escape");
  await publishDialog.waitFor({ state: "hidden" });
  await expectConfirmation(
    adminPage,
    adminPage.getByRole("button", { name: "确认地址并发布" }),
    "请确认作品地址为“http-actions-draft”。首次发布后地址和首次发布时间将固定。",
  );
  const target = adminPage.getByRole("combobox", { name: "卡片主入口" });
  await target.focus();
  await adminPage.keyboard.press("Enter");
  await adminPage.getByRole("option", { name: "外部页面" }).click();
  assert.match(await target.innerText(), /外部页面/);
  await adminPage.getByRole("button", { name: "确认地址并发布" }).click();
  await adminPage.getByRole("alertdialog").getByRole("button", { name: "确认", exact: true }).click();
  await adminPage.getByRole("status").filter({ hasText: "发布前请补齐" }).waitFor();

  let response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  let html = await response.text();
  let publishForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-action"') &&
    form.includes(`name="id" value="${draft.id}"`) &&
    form.includes("确认地址并发布"),
  );
  const invalidPublish = await submitProjectAction(editorPath, publishForm, { id: draft.id }, cookie);
  assert.ok(invalidPublish.status < 400, `无效发布请求失败：${invalidPublish.status}`);
  await invalidPublish.arrayBuffer();
  let project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.status, "DRAFT", "缺少必填字段时不得发布");

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  let editForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft.id}"`),
  );
  const invalidExternalDraft = await submitProjectAction(editorPath, editForm, {
    id: draft.id,
    slug: "http-actions-published",
    name: "HTTP 操作作品",
    description: "用于验证发布和撤下流程。",
    type: "实验项目",
    cardTarget: "EXTERNAL",
    url: "http:ego-missing-route",
    coverImage: "",
    body: "## 正文\n\n已完成发布所需内容。",
    contentLanguage: "zh",
  }, cookie);
  assert.ok(invalidExternalDraft.status < 400);
  await invalidExternalDraft.arrayBuffer();
  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  publishForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-action"') &&
    form.includes(`name="id" value="${draft.id}"`) &&
    form.includes("确认地址并发布"),
  );
  const invalidExternalPublish = await submitProjectAction(editorPath, publishForm, { id: draft.id }, cookie);
  assert.ok(invalidExternalPublish.status < 400);
  await invalidExternalPublish.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.status, "DRAFT", "发布规则应拒绝卡片校验器判定无效的 URL");
  assert.equal(project.firstPublishedAt, null);

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  editForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft.id}"`),
  );
  const saveCompleteDraft = await submitProjectAction(editorPath, editForm, {
    id: draft.id,
    slug: "http-actions-published",
    name: "HTTP 操作作品",
    description: "用于验证发布和撤下流程。",
    type: "实验项目",
    cardTarget: "INTERNAL",
    url: "https://trace.example/project",
    coverImage: "",
    body: "## 正文\n\n已完成发布所需内容。",
    contentLanguage: "zh",
  }, cookie);
  assert.ok(saveCompleteDraft.status < 400, `补齐草稿失败：${saveCompleteDraft.status}`);
  await saveCompleteDraft.arrayBuffer();

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  publishForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-action"') &&
    form.includes(`name="id" value="${draft.id}"`) &&
    form.includes("确认地址并发布"),
  );
  const publish = await submitProjectAction(editorPath, publishForm, { id: draft.id }, cookie);
  assert.ok(publish.status < 400, `发布失败：${publish.status}`);
  await publish.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.status, "PUBLISHED");
  const firstPublishedAt = project.firstPublishedAt;
  assert.ok(firstPublishedAt instanceof Date);

  await adminPage.goto(`${origin}${editorPath}`);
  await expectConfirmation(
    adminPage,
    adminPage.getByRole("button", { name: "保存并更新公开内容" }),
    "保存后会立即更新公开作品。确认继续吗？",
  );
  await expectConfirmation(
    adminPage,
    adminPage.getByRole("button", { name: "撤下作品" }),
    "撤下后作品会立即从公开列表移除，站内地址将返回 404。确认撤下吗？",
  );

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  const invalidUpdateForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft.id}"`),
  );
  const invalidUpdate = await submitProjectAction(editorPath, invalidUpdateForm, {
    id: draft.id,
    slug: "http-actions-published",
    name: "HTTP 操作作品",
    description: "",
    type: "实验项目",
    cardTarget: "INTERNAL",
    url: "https://trace.example/project",
    coverImage: "",
    body: "## 正文\n\n已完成发布所需内容。",
    contentLanguage: "zh",
  }, cookie);
  assert.ok(invalidUpdate.status < 400, `拒绝无效更新失败：${invalidUpdate.status}`);
  await invalidUpdate.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.description, "用于验证发布和撤下流程。", "无效更新不应覆盖公开内容");

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  const withdrawForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-action"') &&
    form.includes(`name="id" value="${draft.id}"`) &&
    form.includes("撤下作品"),
  );
  const withdraw = await submitProjectAction(editorPath, withdrawForm, { id: draft.id }, cookie);
  assert.ok(withdraw.status < 400, `撤下失败：${withdraw.status}`);
  await withdraw.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.status, "WITHDRAWN");
  assert.equal(project.firstPublishedAt.toISOString(), firstPublishedAt.toISOString());
  response = await fetch(`${origin}/zh/projects/http-actions-published`);
  assert.equal(response.status, 404);
  response = await fetch(`${origin}/zh/projects`);
  assert.doesNotMatch(await response.text(), /http-actions-published/);

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  publishForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-action"') &&
    form.includes(`name="id" value="${draft.id}"`) &&
    form.includes("重新发布"),
  );
  const republish = await submitProjectAction(editorPath, publishForm, { id: draft.id }, cookie);
  assert.ok(republish.status < 400, `重新发布失败：${republish.status}`);
  await republish.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.status, "PUBLISHED");
  assert.equal(project.slug, "http-actions-published");
  assert.equal(project.firstPublishedAt.toISOString(), firstPublishedAt.toISOString());

  response = await fetch(`${origin}${editorPath}`, { headers: { cookie } });
  html = await response.text();
  const publishedEditForm = getProjectForm(html, (form) =>
    form.includes('class="admin-project-form"') && form.includes(`name="id" value="${draft.id}"`),
  );
  const renamePublishedProject = await submitProjectAction(editorPath, publishedEditForm, {
    id: draft.id,
    slug: "changed-after-first-publish",
    name: "HTTP 操作作品",
    description: "用于验证发布和撤下流程。",
    type: "实验项目",
    cardTarget: "INTERNAL",
    url: "https://trace.example/project",
    coverImage: "",
    body: "## 正文\n\n已完成发布所需内容。",
    contentLanguage: "zh",
  }, cookie);
  assert.ok(renamePublishedProject.status < 400, `编辑已发布作品失败：${renamePublishedProject.status}`);
  await renamePublishedProject.arrayBuffer();
  project = await prisma.project.findUnique({ where: { id: draft.id } });
  assert.equal(project.slug, "http-actions-published", "首次发布后应保留作品地址");
});


test("站长可通过编辑页发布草稿，匿名访客随后能打开文章", { smoke: true, timeout: 60_000 }, async () => {
  const token = randomUUID();
  const slug = `article-smoke-${randomUUID()}`;
  const title = "发布验收文章";
  const existingOwner = await prisma.user.findUnique({ where: { email: ownerEmail } });
  const owner = existingOwner ?? await prisma.user.create({
    data: { id: randomUUID(), name: "发布验收站长", email: ownerEmail, emailVerified: true },
  });
  await prisma.session.create({
    data: { id: randomUUID(), token, userId: owner.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
  });

  let ownerContext;
  let visitorContext;
  let draftId;
  try {
    await stopServer();
    await startServer(true);
    ownerContext = await browser.newContext();
    await ownerContext.addCookies([{
      name: "better-auth.session_token",
      value: sessionCookie(token).slice("better-auth.session_token=".length),
      url: origin,
    }]);
    const editor = await ownerContext.newPage();
    await editor.goto(`${origin}/admin/articles/new`);
    await editor.getByLabel("标题", { exact: true }).fill(title);
    await editor.getByLabel("摘要", { exact: true }).fill("文章发布流程验收摘要。");
    await editor.getByRole("combobox", { name: "正文语言" }).click();
    await editor.getByRole("option", { name: "简体中文" }).click();
    await editor.getByLabel("正文 Markdown").fill("## 发布验收正文");
    await editor.getByRole("button", { name: "保存草稿" }).click();
    await editor.waitForURL((url) => url.pathname.startsWith("/admin/articles/") && !url.pathname.endsWith("/new"));
    draftId = new URL(editor.url()).pathname.split("/").at(-1);

    visitorContext = await browser.newContext({ reducedMotion: "reduce" });
    const publicPath = `${origin}/zh/articles/${slug}`;
    assert.equal((await visitorContext.request.get(publicPath)).status(), 404);
    await editor.getByLabel("文章网址").fill(slug);
    await editor.getByRole("button", { name: "发布文章" }).click();
    await editor.getByRole("alertdialog").getByRole("button", { name: "发布文章" }).click();
    const publicLink = editor.getByRole("link", { name: "查看公开页面" });
    const publishError = editor.locator(".article-editor").getByRole("alert");
    await publicLink.or(publishError).first().waitFor();
    assert.deepEqual(await publishError.allTextContents(), []);
    assert.equal(await publicLink.getAttribute("href"), `/zh/articles/${slug}`);

    const visitor = await visitorContext.newPage();
    const response = await visitor.goto(publicPath);
    assert.equal(response?.status(), 200);
    await visitor.getByRole("heading", { name: title, exact: true }).waitFor();
  } finally {
    await ownerContext?.close();
    await visitorContext?.close();
    await stopServer();
    if (draftId) await prisma.article.deleteMany({ where: { id: draftId } });
    await prisma.session.delete({ where: { token } });
    if (!existingOwner) await prisma.user.delete({ where: { id: owner.id } });
    await startServer(false);
  }
});

test("文章读取失败后可重试并恢复列表", { timeout: 90_000 }, async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/zh/articles`);
    run("docker", [...composeArgs, "stop", "postgres"]);
    await page.goto(`${origin}/zh/articles?q=${randomUUID()}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "重试" }).waitFor({ timeout: 30_000 });
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction((width) => document.documentElement.clientWidth === width, viewport.width);
      await page.waitForFunction(() => {
        const section = document.querySelector(".articles-index__section");
        return section && Number.parseFloat(getComputedStyle(section).minHeight) > 300;
      }, null, { timeout: 10_000 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const layout = await page.locator(".public-content").evaluate((element) => ({
        bottom: element.getBoundingClientRect().bottom,
        heroHeight: document.querySelector(".articles-index__hero")?.getBoundingClientRect().height,
        sectionMinHeight: getComputedStyle(document.querySelector(".articles-index__section")).minHeight,
        viewportHeight: innerHeight,
      }));
      assert.ok(layout.bottom >= viewport.height - 1, `失败状态的页脚应在首屏之外：${JSON.stringify(layout)}`);
    }
    run("docker", [...composeArgs, "up", "-d", "--wait", "postgres"]);
    await page.getByRole("button", { name: "重试" }).click();
    await page.getByText("没有找到匹配的文章。").waitFor({ timeout: 30_000 });
  } finally {
    run("docker", [...composeArgs, "start", "postgres"]);
    await context.close();
  }
});


test("空文章列表的双语入口与短页脚位置", { timeout: 60_000 }, async () => {
  const published = await prisma.article.findMany({ where: { status: "PUBLISHED" }, select: { id: true } });
  try {
    await prisma.article.updateMany({ where: { status: "PUBLISHED" }, data: { status: "WITHDRAWN" } });
    await stopServer();
    await startServer(false);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
      const page = await context.newPage();
      try {
        for (const [locale, label, empty] of [["zh", "全部文章", "文章正在整理中，稍后再来看看。"], ["en", "All articles", "Articles are being prepared. Please check back soon."]]) {
          await page.goto(`${origin}/${locale}/articles`);
          await page.getByText(empty).waitFor();
          const bottom = await page.locator(".public-content").evaluate((element) => element.getBoundingClientRect().bottom);
          assert.ok(bottom >= viewport.height - 1, `页脚应在首屏之外：${locale} ${viewport.width} ${bottom}`);
          await page.getByRole("link", { name: label, exact: true }).first().click();
          assert.equal(new URL(page.url()).hash, "#articles-index-title");
          assert.ok(await page.locator("#articles-index-title").isVisible());
          const position = await page.locator(".public-content").evaluate((content) => ({ bottom: content.getBoundingClientRect().bottom, height: innerHeight, target: document.querySelector("#articles-index-title").getBoundingClientRect().top }));
          assert.ok(position.bottom >= position.height - 1, `跳转后不应露出页脚：${JSON.stringify(position)}`);
        }
      } finally {
        await context.close();
      }
    }
    assert.equal((await fetch(`${origin}/zh/articles/no-such-article-82`)).status, 404);
  } finally {
    await prisma.article.updateMany({ where: { id: { in: published.map(({ id }) => id) } }, data: { status: "PUBLISHED" } });
    await stopServer();
    await startServer(false);
  }
});


test("文章加载时显示列表骨架并在数据返回后显示结果", { timeout: 60_000 }, async () => {
  const id = `skeleton-${randomUUID()}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await prisma.article.create({ data: {
      id, slug: id, title: id, excerpt: "骨架屏测试文章", bodyLanguage: "zh",
      body: "骨架屏测试正文", status: "PUBLISHED", firstPublishedAt: new Date(),
    } });
    await stopServer();
    await startServer(false);
    await page.goto(`${origin}/zh/articles`);
    run("docker", [...composeArgs, "pause", "postgres"]);
    await page.goto(`${origin}/zh/articles?q=${id}`, { waitUntil: "commit" });
    await page.getByRole("main", { name: "正在加载文章" }).waitFor({ timeout: 15_000 });
    assert.ok(await page.locator(".articles-index__skeleton-card").first().isVisible());
    run("docker", [...composeArgs, "unpause", "postgres"]);
    await page.getByRole("link", { name: id }).first().waitFor({ timeout: 20_000 });
    await page.goto(`${origin}/zh/articles?q=${randomUUID()}`);
    await page.locator(".articles-index__empty:visible").filter({ hasText: "没有找到匹配的文章。" }).first().waitFor();
    assert.ok(await page.getByRole("link", { name: "清除筛选" }).first().isVisible());
  } finally {
    try { run("docker", [...composeArgs, "unpause", "postgres"], { stdio: "ignore" }); } catch {}
    await context.close();
    await prisma.article.deleteMany({ where: { id } });
  }
});


test("首页切换其他页面后页脚回到顶部按钮仍可滚动到顶部", { timeout: 90_000 }, async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      const scrollToBottom = async () => {
        await page.waitForFunction(() => {
          const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
          window.scrollTo(0, maxScroll);
          return maxScroll > 100 && Math.abs(window.scrollY - maxScroll) <= 2;
        }, { timeout: 5_000 });
      };

      const clickBackToTop = async (step) => {
        await scrollToBottom();
        await page.locator("a.public-footer__top").click();
        await page.waitForFunction(() => window.scrollY === 0, { timeout: 5_000 })
          .catch(async () => {
            const scrollY = await page.evaluate(() => window.scrollY);
            assert.equal(scrollY, 0, `${step}（${viewport.width}x${viewport.height}）点击回到顶部后应回到页面顶部`);
          });
      };

      await page.goto(`${origin}/zh`, { waitUntil: "networkidle" });
      await clickBackToTop("首页首次");

      await page.getByRole("button", { name: "打开菜单" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "文章" }).click();
      await page.waitForURL("**/zh/articles");
      await page.waitForLoadState("networkidle");
      await clickBackToTop("切换至文章列表后首次");
      await clickBackToTop("切换至文章列表后再次");

      await page.getByRole("button", { name: "打开菜单" }).click();
      await page.getByRole("dialog").getByRole("link", { name: "作品" }).click();
      await page.waitForURL("**/zh/projects");
      await page.waitForLoadState("networkidle");
      await clickBackToTop("切换至作品列表后");
    } finally {
      await context.close();
    }
  }
});
