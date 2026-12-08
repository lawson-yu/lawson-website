import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { before, after, test } from "node:test";
import { Client } from "pg";

const container = `lawson-107-seo-${randomUUID()}`;
let server;
let origin;
let output = "";

before(async () => {
  execFileSync("docker", ["run", "-d", "--rm", "--name", container, "-e", "POSTGRES_USER=test", "-e", "POSTGRES_PASSWORD=test", "-e", "POSTGRES_DB=test", "-p", "127.0.0.1::5432", "postgres:18-alpine"]);
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      execFileSync("docker", ["exec", container, "pg_isready", "-U", "test", "-d", "test"], { stdio: "ignore" });
      break;
    } catch { await delay(500); }
  }
  const mapped = execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" }).trim().split("\n")[0];
  const databaseUrl = `postgresql://test:test@${mapped}/test`;
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "pipe" });
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query(`INSERT INTO "Article" ("id", "slug", "title", "excerpt", "bodyLanguage", "body", "status", "firstPublishedAt", "updatedAt") VALUES
      ('a', 'seo-article', '文章 </script> 标题', '文章摘要', 'zh', '文章公开正文', 'PUBLISHED', '2026-01-02T00:00:00Z', NOW()),
      ('draft', 'seo-draft', '草稿', '', 'zh', '草稿正文', 'DRAFT', NOW(), NOW()),
      ('withdrawn', 'seo-withdrawn', '撤下', '', 'en', '撤下正文', 'WITHDRAWN', NOW(), NOW())`);
    await db.query(`INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "cardTarget", "url", "status", "firstPublishedAt", "updatedAt") VALUES
      ('p', 'seo-project', 'Project title', 'Project summary', 'App', 'Project public body', 'en', 'INTERNAL', NULL, 'PUBLISHED', '2026-02-03T00:00:00Z', NOW()),
      ('external', 'seo-external', 'External', 'External summary', 'App', 'External body', 'en', 'EXTERNAL', 'https://example.com', 'PUBLISHED', NOW(), NOW())`);
  } finally { await db.end(); }
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  origin = `http://127.0.0.1:${port}`;
  server = spawn("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, DATABASE_URL: databaseUrl, SITE_URL: origin, BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "test-107-secret-at-least-32-characters" }, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(output);
    try { await fetch(origin); return; } catch { await delay(500); }
  }
  throw new Error(`服务启动超时：${output}`);
}, { timeout: 120_000 });

after(() => {
  if (server && server.exitCode === null) server.kill("SIGTERM");
  try { execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" }); } catch {}
});

test("公开详情的结构化数据与正文和首选地址一致", async () => {
  for (const item of [
    { section: "articles", slug: "seo-article", language: "zh", title: "文章 </script> 标题", description: "文章摘要", body: "文章公开正文", type: "BlogPosting", date: "2026-01-02T00:00:00.000Z" },
    { section: "projects", slug: "seo-project", language: "en", title: "Project title", description: "Project summary", body: "Project public body", type: "CreativeWork", date: "2026-02-03T00:00:00.000Z" },
  ]) {
    const canonical = `${origin}/${item.language}/${item.section}/${item.slug}`;
    for (const locale of ["zh", "en"]) {
      const response = await fetch(`${origin}/${locale}/${item.section}/${item.slug}`);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.ok(html.includes(item.body));
      assert.ok(html.includes(`<link rel="canonical" href="${canonical}"`));
      assert.ok(html.includes(`<meta property="og:url" content="${canonical}"`));
      assert.ok(html.includes(`<meta property="og:locale" content="${item.language === "zh" ? "zh_CN" : "en_US"}"`));
      assert.ok(html.includes(`<article lang="${item.language}"`));
      const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      assert.ok(match, "公开详情应包含 JSON-LD");
      const data = JSON.parse(match[1]);
      assert.equal(data["@context"], "https://schema.org");
      assert.equal(data["@type"], item.type);
      assert.equal(data.headline ?? data.name, item.title);
      assert.equal(data.description, item.description);
      assert.equal(data.url, canonical);
      assert.equal(data.inLanguage, item.language);
      assert.equal(data.datePublished, item.date);
      if (item.section === "articles") assert.equal(data.author.name, "Lawson");
    }
  }
  const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
  assert.ok(sitemap.includes(`${origin}/zh/articles/seo-article`));
  assert.ok(sitemap.includes(`${origin}/en/projects/seo-project`));
  for (const [section, slug] of [["articles", "seo-draft"], ["articles", "seo-withdrawn"], ["projects", "seo-external"]]) {
    const response = await fetch(`${origin}/zh/${section}/${slug}`);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /application\/ld\+json/);
    assert.ok(!sitemap.includes(slug));
  }
});

test("robots 允许搜索和引用，限制可区分的训练爬虫", async () => {
  const text = await (await fetch(`${origin}/robots.txt`)).text();
  assert.match(text, /User-Agent: \*\s+Allow: \/\s+Disallow: \/admin\s+Disallow: \/api\//i);
  for (const bot of ["GPTBot", "Google-Extended", "ClaudeBot"]) {
    assert.match(text, new RegExp(`User-Agent: ${bot}\\s+Disallow: /`, "i"));
  }
  assert.match(text, /Sitemap: .*\/sitemap\.xml/i);
});
