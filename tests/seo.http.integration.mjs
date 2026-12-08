import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("不设 SITE_URL 构建生产产物后，运行时设置的 SITE_URL 决定 /robots.txt 的 Sitemap 且规则不变", { timeout: 180_000 }, async (t) => {
  const buildId = `seo-robots-${randomUUID().slice(0, 8)}`;
  const tsconfig = `.${buildId}.tsconfig.json`;
  const distDir = `.next/${buildId}`;
  let prodServer;
  t.after(async () => {
    if (prodServer && prodServer.exitCode === null) {
      prodServer.kill("SIGTERM");
      await Promise.race([once(prodServer, "exit"), delay(5000)]);
      if (prodServer.exitCode === null) prodServer.kill("SIGKILL");
    }
    rmSync(tsconfig, { force: true });
    rmSync(distDir, { recursive: true, force: true });
  });

  writeFileSync(tsconfig, readFileSync("tsconfig.json"));
  const buildEnv = { ...process.env };
  delete buildEnv.SITE_URL;
  delete buildEnv.BETTER_AUTH_URL;
  delete buildEnv.DATABASE_URL;
  buildEnv.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = "test-robots-build-encryption-key";
  buildEnv.NEXT_TELEMETRY_DISABLED = "1";
  buildEnv.TEST_NEXT_DIST_DIR = distDir;
  buildEnv.TEST_NEXT_TSCONFIG_PATH = tsconfig;

  execFileSync("pnpm", ["exec", "next", "build"], { env: buildEnv, encoding: "utf8", timeout: 120_000 });

  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  const localOrigin = `http://127.0.0.1:${port}`;
  const runtimeSiteUrl = "https://runtime-seo.example.test";
  let prodOutput = "";
  prodServer = spawn("pnpm", ["exec", "next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: {
      ...buildEnv,
      SITE_URL: runtimeSiteUrl,
      BETTER_AUTH_URL: runtimeSiteUrl,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  prodServer.stdout.on("data", (chunk) => { prodOutput += chunk; });
  prodServer.stderr.on("data", (chunk) => { prodOutput += chunk; });

  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (prodServer.exitCode !== null) throw new Error(prodOutput);
    try {
      const probe = await fetch(`${localOrigin}/robots.txt`);
      if (probe.ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(250);
  }
  if (!ready) throw new Error(`生产服务启动超时：${prodOutput}`);

  const response = await fetch(`${localOrigin}/robots.txt`);
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /User-Agent: \*\s+Allow: \/\s+Disallow: \/admin\s+Disallow: \/api\//i);
  for (const bot of ["GPTBot", "Google-Extended", "ClaudeBot"]) {
    assert.match(text, new RegExp(`User-Agent: ${bot}\\s+Disallow: /`, "i"));
  }
  assert.match(text, new RegExp(`^Sitemap: ${runtimeSiteUrl}/sitemap\\.xml$`, "im"));
  assert.doesNotMatch(text, /localhost:3000/);
});
