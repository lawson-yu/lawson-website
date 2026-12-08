import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Client } from "pg";
import { chromium } from "playwright";

test("公开订阅源提供可发现的有效 XML，并在内容撤下与重新发布后保留标识", { timeout: 180_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lawson-rss-"));
  const project = `lawson-rss-${randomUUID().slice(0, 8)}`;
  const file = join(dir, "compose.yaml");
  writeFileSync(file, `services:\n  postgres:\n    image: postgres:18-alpine\n    environment:\n      POSTGRES_USER: test\n      POSTGRES_PASSWORD: test\n      POSTGRES_DB: test\n    ports:\n      - "127.0.0.1::5432"\n    healthcheck:\n      test: [CMD-SHELL, "pg_isready -U test -d test"]\n      interval: 1s\n      timeout: 1s\n      retries: 20\n`);
  const compose = ["compose", "-p", project, "-f", file];
  let server;
  let db;
  let browser;
  t.after(async () => {
    server?.kill("SIGTERM");
    await browser?.close();
    await db?.end();
    try { execFileSync("docker", [...compose, "down", "-v"], { stdio: "ignore" }); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  execFileSync("docker", [...compose, "up", "-d", "--wait"], { stdio: "ignore" });
  const address = execFileSync("docker", [...compose, "port", "postgres", "5432"], { encoding: "utf8" }).trim();
  const databaseUrl = `postgresql://test:test@${address}/test`;
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATABASE_URL: databaseUrl, SITE_URL: origin, BETTER_AUTH_URL: "", BETTER_AUTH_SECRET: "" };
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { env, stdio: "ignore" });
  db = new Client({ connectionString: databaseUrl });
  await db.connect();
  await db.query(`INSERT INTO "Article" ("id", "slug", "title", "excerpt", "body", "bodyLanguage", "status", "firstPublishedAt", "updatedAt") VALUES
    ('a', 'article-a', '文章 & <标题>', '摘要 & <内容>', '正文', 'en', 'PUBLISHED', '2024-01-01', NOW()),
    ('draft', 'article-draft', '草稿', '摘要', '正文', 'zh', 'DRAFT', NULL, NOW()),
    ('withdrawn', 'article-withdrawn', '撤下文章', '摘要', '正文', 'zh', 'WITHDRAWN', '2023-01-01', NOW())`);
  await db.query(`INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "url", "status", "firstPublishedAt", "updatedAt") VALUES
    ('p', 'project-p', '作品 & 名称', '作品摘要', '', '正文', 'zh', 'INTERNAL', NULL, 'PUBLISHED', '2024-02-01', NOW()),
    ('e', 'project-e', '外链作品', '外链摘要', '', NULL, NULL, 'EXTERNAL', 'https://example.com/?a=1&b=2', 'PUBLISHED', '2024-03-01', NOW()),
    ('w', 'project-w', '撤下作品', '摘要', '', '正文', 'zh', 'INTERNAL', NULL, 'WITHDRAWN', '2023-01-01', NOW())`);
  async function start() {
    server = spawn("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], { env, stdio: "ignore" });
    for (let i = 0; i < 240; i++) { try { await fetch(origin); return; } catch { await delay(250); } }
    throw new Error("测试服务器启动超时");
  }
  async function restart() { server.kill("SIGTERM"); await new Promise((resolve) => server.once("exit", resolve)); await start(); }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  async function feed(path) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/rss\+xml/);
    const xml = await response.text();
    const valid = await page.evaluate((text) => !new DOMParser().parseFromString(text, "application/xml").querySelector("parsererror"), xml);
    assert.ok(valid, "订阅源必须是有效 XML");
    return xml;
  }
  await start();
  const html = await (await fetch(`${origin}/zh`)).text();
  for (const path of ["/rss.xml", "/rss/articles.xml", "/rss/projects.xml"]) assert.ok(html.includes(`href="${path}"`), `缺少订阅入口 ${path}`);
  const all = await feed("/rss.xml");
  const articles = await feed("/rss/articles.xml");
  const projects = await feed("/rss/projects.xml");
  assert.match(all, /文章 &amp; &lt;标题&gt;/);
  assert.match(all, /摘要 &amp; &lt;内容&gt;/);
  assert.match(all, new RegExp(`${origin}/en/articles/article-a`));
  assert.match(all, new RegExp(`${origin}/zh/projects/project-p`));
  assert.match(all, /https:\/\/example.com\/\?a=1&amp;b=2/);
  assert.doesNotMatch(all, /草稿|撤下文章|撤下作品/);
  assert.match(articles, /文章 &amp;/); assert.doesNotMatch(articles, /外链作品|作品摘要/);
  assert.match(projects, /外链作品/); assert.doesNotMatch(projects, /文章 &amp;/);
  assert.ok(all.indexOf("外链作品") < all.indexOf("作品 &amp;") && all.indexOf("作品 &amp;") < all.indexOf("文章 &amp;"));
  const item = all.match(/<item>[^]*?<\/item>/g)?.find((entry) => entry.includes("<title>文章 &amp; &lt;标题&gt;</title>"));
  assert.ok(item);
  const guid = item.match(/<guid[^>]*>([^<]+)<\/guid>/)?.[1];
  const date = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    return doc.evaluate("string(/rss/channel/item[title='文章 & <标题>']/pubDate)", doc, null, XPathResult.STRING_TYPE, null).stringValue;
  }, all);
  assert.ok(guid); assert.equal(date, "Mon, 01 Jan 2024 00:00:00 GMT");
  const externalItem = all.match(/<item>[^]*?<\/item>/g)?.find((entry) => entry.includes("<title>外链作品</title>"));
  const externalGuid = externalItem?.match(/<guid[^>]*>([^<]+)<\/guid>/)?.[1];
  assert.ok(externalGuid);
  await db.query(`UPDATE "Article" SET "status" = 'WITHDRAWN', "title" = '修改后的标题' WHERE "id" = 'a'`);
  await db.query(`UPDATE "Project" SET "status" = 'WITHDRAWN', "name" = '修改后的作品', "url" = 'https://example.org/new' WHERE "id" = 'e'`);
  await restart();
  assert.doesNotMatch(await feed("/rss.xml"), /修改后的标题|修改后的作品/);
  await db.query(`UPDATE "Article" SET "status" = 'PUBLISHED' WHERE "id" = 'a'`);
  await db.query(`UPDATE "Project" SET "status" = 'PUBLISHED' WHERE "id" = 'e'`);
  await restart();
  const republished = await feed("/rss.xml");
  const updated = republished.match(/<item>[^]*?<\/item>/g)?.find((entry) => entry.includes("<title>修改后的标题</title>"));
  assert.ok(updated); assert.ok(updated.includes(guid)); assert.ok(updated.includes(date));
  const updatedProject = republished.match(/<item>[^]*?<\/item>/g)?.find((entry) => entry.includes("<title>修改后的作品</title>"));
  assert.ok(updatedProject); assert.ok(updatedProject.includes(externalGuid));
  assert.ok(updatedProject.includes("Fri, 01 Mar 2024 00:00:00 GMT"));
  assert.ok(updatedProject.includes("https://example.org/new"));
});
