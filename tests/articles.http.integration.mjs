import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { makeSignature } from "better-auth/crypto";
import { Client } from "pg";
import { chromium } from "playwright";

const projectRoot = new URL("../", import.meta.url);
let server;
let origin;
let serverOutput = "";
let ownerCookie;

function decodeHtml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? decodeHtml(match[1]) : null;
}

async function submitArticleForm(path, html, intent, fields = {}) {
  const form = html.match(/<form\b[^>]*class="article-editor"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(form, "文章编辑页应包含编辑表单");
  const formData = new FormData();
  for (const input of form[0].matchAll(/<input\b[^>]*>/g)) {
    const tag = input[0];
    const name = attribute(tag, "name");
    const value = attribute(tag, "value");
    if (name && attribute(tag, "type") === "hidden") formData.append(name, value ?? "");
    else if (name) formData.set(name, value ?? "");
  }
  for (const textarea of form[0].matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = attribute(`<textarea ${textarea[1]}>`, "name");
    if (name) formData.set(name, decodeHtml(textarea[2]));
  }
  for (const select of form[0].matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const name = attribute(`<select ${select[1]}>`, "name");
    const selected = [...select[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)]
      .find((option) => /\bselected(?:="")?/.test(option[1]));
    if (name && selected) {
      formData.set(name, attribute(`<option ${selected[1]}>`, "value") ?? decodeHtml(selected[2]));
    }
  }
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  formData.set("intent", intent);

  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { cookie: ownerCookie, origin },
    body: formData,
    redirect: "manual",
  });
}

function redirectPath(response) {
  const location = response.headers.get("location");
  if (location) return new URL(location, origin).pathname;
  const actionRedirect = response.headers.get("x-action-redirect");
  if (actionRedirect) return actionRedirect.split(";", 1)[0];
  return null;
}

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

before(async () => {
  const port = await reservePort();
  origin = `http://127.0.0.1:${port}`;
  const standalone = process.env.TEST_NEXT_COMMAND === "standalone";
  const nextCommand = process.env.TEST_NEXT_COMMAND === "start" ? "start" : "dev";
  server = spawn(
    standalone ? process.execPath : "pnpm",
    standalone ? ["server.js"] : ["exec", "next", nextCommand, "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: standalone ? new URL(".next/standalone/", projectRoot) : projectRoot,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        HOSTNAME: "127.0.0.1",
        PORT: String(port),
        BETTER_AUTH_URL: process.env.TEST_AUTH_SECRET ? origin : "",
        BETTER_AUTH_SECRET: process.env.TEST_AUTH_SECRET ?? "",
        GOOGLE_CLIENT_ID: process.env.TEST_AUTH_SECRET ? "test-client-id" : "",
        GOOGLE_CLIENT_SECRET: process.env.TEST_AUTH_SECRET ? "test-client-secret" : "",
        ADMIN_EMAILS: process.env.TEST_ADMIN_EMAILS ?? "",
      },
    },
  );
  server.stdout.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  server.stderr.setEncoding("utf8").on("data", (chunk) => (serverOutput += chunk));
  const sessionToken = process.env.TEST_OWNER_SESSION_TOKEN;
  const secret = process.env.TEST_AUTH_SECRET;
  if (sessionToken && secret) {
    ownerCookie = `better-auth.session_token=${sessionToken}.${await makeSignature(sessionToken, secret)}`;
  }

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Next.js 提前退出：\n${serverOutput}`);
    try {
      await fetch(`${origin}/`);
      return;
    } catch {
      await delay(250);
    }
  }
  throw new Error(`Next.js 启动超时：\n${serverOutput}`);
}, { timeout: 65_000 });

after(async () => {
  if (!server || server.exitCode !== null) return;
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5_000)]);
});

test("双语文章与作品列表、详情只公开已发布内容，草稿、撤下和无效地址返回真实 404", async () => {
  for (const locale of ["zh", "en"]) {
    const listResponse = await fetch(`${origin}/${locale}/articles`);
    const list = await listResponse.text();

    assert.equal(listResponse.status, 200);
    assert.match(list, locale === "zh" ? /最新文章/ : /Latest articles/);
    assert.match(list, /已发布的文章/, `公开文章列表缺少发布内容。Next 日志：\n${serverOutput.slice(-4_000)}`);
    const publishedLink = [...list.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .find((href) => new URL(href, origin).pathname === `/${locale}/articles/published-article`);
    assert.ok(publishedLink, `${locale} 列表应链接到发布文章`);
    const returnTo = new URL(publishedLink, origin).searchParams.get("returnTo");
    assert.ok(returnTo, "文章卡片应保留原列表地址");
    assert.equal(new URL(returnTo, origin).pathname, "/articles");
    assert.doesNotMatch(list, /未发布的文章|已撤下的文章/);

    const detailResponse = await fetch(`${origin}/${locale}/articles/published-article`);
    const detail = await detailResponse.text();

    assert.equal(detailResponse.status, 200);
    assert.match(detail, /已发布的文章/);
    assert.match(detail, /Lawson/);
    assert.match(detail, /主要内容/);
    assert.match(detail, /<h2 id="主要内容" tabindex="-1">/);
    assert.match(detail, /href="#setext-heading">Setext Heading<\/a>/);
    assert.match(detail, /<h2 id="setext-heading" tabindex="-1">Setext Heading<\/h2>/);
    assert.match(detail, /article-reading__tags/);
    assert.match(detail, /AI/);
    assert.match(detail, /content-reading__cover/);
    assert.match(detail, /<time dateTime=/i);
    assert.match(detail, /文章摘要/);
    assert.match(detail, new RegExp(`<html[^>]*lang="${locale}"`));
    assert.match(detail, /<article[^>]*lang="zh"/);

    const projectsResponse = await fetch(`${origin}/${locale}/projects`);
    const projects = await projectsResponse.text();
    assert.equal(projectsResponse.status, 200);
    assert.match(projects, /已发布作品/);
    assert.match(projects, new RegExp(`href="/${locale}/projects/published-internal-project"`));
    assert.doesNotMatch(projects, /未发布内链作品|已撤下内链作品/);

    const projectResponse = await fetch(`${origin}/${locale}/projects/published-internal-project`);
    const project = await projectResponse.text();
    assert.equal(projectResponse.status, 200);
    assert.match(project, /<h1[^>]*>已发布作品<\/h1>/);
    assert.match(project, /<h2[^>]*>项目正文/);
    assert.match(project, /跨语言界面下的项目内容。/);
    assert.match(project, new RegExp(`<html[^>]*lang="${locale}"`));
    assert.match(project, /<article[^>]*lang="zh"/);
  }

  for (const locale of ["zh", "en"]) {
    for (const slug of ["missing-article", "draft-article", "withdrawn-article"]) {
      const response = await fetch(`${origin}/${locale}/articles/${slug}`);
      await response.text();

      assert.equal(response.status, 404, `${locale}/${slug} 必须返回 HTTP 404`);
    }
    for (const slug of ["missing-project", "legacy-internal", "withdrawn-internal-project", "personal-website"]) {
      const response = await fetch(`${origin}/${locale}/projects/${slug}`);
      assert.equal(response.status, 404, `${locale}/${slug} 必须返回 HTTP 404`);
    }
  }
});

test("站长可从列表取消和确认永久删除草稿", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  await database.query(`INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ('issue75-draft', '待删除的文章', 'DRAFT', NOW())`);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const separator = ownerCookie.indexOf("=");
    await context.addCookies([{ name: ownerCookie.slice(0, separator), value: ownerCookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage();
    await page.goto(`${origin}/admin/articles?status=DRAFT`);
    const row = page.getByRole("row", { name: /待删除的文章/ });
    await row.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "永久删除" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText(/待删除的文章/).waitFor();
    await dialog.getByText(/访问记录.*清除/).waitFor();
    await dialog.getByText(/404/).waitFor();
    await dialog.getByRole("button", { name: "取消" }).click();
    assert.equal(await row.count(), 1);
    await row.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "永久删除" }).click();
    await dialog.getByRole("button", { name: "确认删除" }).click();
    await row.waitFor({ state: "detached" });
    await context.close();
  } finally {
    await browser.close();
    await database.query(`DELETE FROM "Article" WHERE "id" = 'issue75-draft'`);
    await database.end();
  }
});

test("文章和作品可从列表移出首页、撤下并删除访问记录", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  await database.query(`INSERT INTO "user" ("id", "name", "email", "updatedAt") VALUES ('issue75-visitor', '测试访客', 'issue75@example.test', NOW())`);
  await database.query(`INSERT INTO "Article" ("id", "slug", "title", "excerpt", "body", "bodyLanguage", "status", "featuredRank", "firstPublishedAt", "updatedAt") VALUES ('issue75-article', 'issue75-article', '操作测试文章', '摘要', '正文', 'zh', 'PUBLISHED', 99, NOW(), NOW())`);
  await database.query(`INSERT INTO "Project" ("id", "slug", "name", "description", "type", "body", "contentLanguage", "status", "featuredRank", "firstPublishedAt", "updatedAt") VALUES ('issue75-project', 'issue75-project', '操作测试作品', '摘要', '应用', '正文', 'zh', 'PUBLISHED', 99, NOW(), NOW())`);
  await database.query(`INSERT INTO "session" ("id", "token", "userId", "expiresAt", "updatedAt") VALUES ('issue75-session', 'issue75-token', 'issue75-visitor', NOW() + INTERVAL '1 hour', NOW())`);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const separator = ownerCookie.indexOf("=");
    await context.addCookies([{ name: ownerCookie.slice(0, separator), value: ownerCookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage();
    const visitor = await browser.newContext();
    const visitorCookie = `issue75-token.${await makeSignature("issue75-token", process.env.TEST_AUTH_SECRET)}`;
    await visitor.addCookies([{ name: "better-auth.session_token", value: visitorCookie, url: origin }]);
    const visitorPage = await visitor.newPage();
    for (const kind of ["articles", "projects"]) {
      const response = await visitorPage.goto(`${origin}/admin/${kind}`);
      assert.notEqual(response.status(), 200, "非站长不能访问后台列表");
    }
    for (const [kind, title, id, model, visits, visitColumn] of [
      ["articles", "操作测试文章", "issue75-article", "Article", "ArticleVisit", "articleId"],
      ["projects", "操作测试作品", "issue75-project", "Project", "ProjectVisit", "projectId"],
    ]) {
      await visitorPage.goto(`${origin}/zh/${kind}/${id}`);
      await visitorPage.getByText(title, { exact: true }).first().waitFor();
      let recorded;
      for (let attempt = 0; attempt < 40; attempt++) {
        recorded = await database.query(`SELECT count(*)::int AS count FROM "${visits}" WHERE "${visitColumn}" = $1 AND "visitorId" = 'issue75-visitor'`, [id]);
        if (recorded.rows[0].count === 1) break;
        await delay(100);
      }
      assert.equal(recorded.rows[0].count, 1, "登录访客打开详情应产生访问记录");
      await page.goto(`${origin}/admin/visitors`);
      await page.getByText(title, { exact: true }).first().waitFor();
      await page.goto(`${origin}/admin/${kind}?status=PUBLISHED`);
      let row = page.getByRole("row", { name: new RegExp(title) });
      await row.getByRole("button", { name: "操作" }).click();
      assert.equal(await page.getByRole("menuitem", { name: "永久删除" }).count(), 0);
      await page.getByRole("menuitem", { name: "移出首页" }).click();
      await row.getByText("首页精选 · 第 99 位").waitFor({ state: "detached" });
      assert.equal((await fetch(`${origin}/zh/${kind}/${id}`)).status, 200);
      const removed = await database.query(`SELECT "status", "featuredRank" FROM "${model}" WHERE "id" = $1`, [id]);
      assert.equal(removed.rows[0].status, "PUBLISHED");
      assert.equal(removed.rows[0].featuredRank, null);
      const ranks = await database.query(`SELECT "featuredRank" FROM "${model}" WHERE "status" IN ('PUBLISHED', 'WITHDRAWN') AND "featuredRank" IS NOT NULL ORDER BY "featuredRank", "id"`);
      assert.deepEqual(ranks.rows.map((item) => item.featuredRank), ranks.rows.map((_, index) => index + 1), "移出首页后剩余排序应连续");
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "撤下", exact: true }).click();
      await row.waitFor({ state: "detached" });
      assert.equal((await fetch(`${origin}/zh/${kind}/${id}`)).status, 404);
      await page.goto(`${origin}/admin/visitors`);
      await page.getByText(title, { exact: true }).first().waitFor();
      await page.goto(`${origin}/admin/${kind}?status=WITHDRAWN`);
      row = page.getByRole("row", { name: new RegExp(title) });
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "永久删除" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
      await page.getByRole("alertdialog").waitFor({ state: "hidden" });
      await row.waitFor({ state: "detached" });
      const remaining = await database.query(`SELECT count(*)::int AS count FROM "${visits}" WHERE "${visitColumn}" = $1`, [id]);
      assert.equal(remaining.rows[0].count, 0);
      assert.equal((await fetch(`${origin}/zh/${kind}/${id}`)).status, 404);
      await page.goto(`${origin}/admin/visitors`);
      await page.locator("#visitor-issue75-visitor").getByText("issue75@example.test").waitFor();
      assert.equal(await page.getByText(title, { exact: true }).count(), 0, "删除后访客记录页面不能显示已删除内容");
    }
    await visitor.close();
    await context.close();
  } finally {
    await browser.close();
    await database.query(`DELETE FROM "Article" WHERE "id" = 'issue75-article'`);
    await database.query(`DELETE FROM "Project" WHERE "id" = 'issue75-project'`);
    await database.query(`DELETE FROM "user" WHERE "id" = 'issue75-visitor'`);
    await database.end();
  }
});

test("删除末页最后一条后返回上一页并保留筛选", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [kind, model] of [["articles", "Article"], ["projects", "Project"]]) {
      const count = Number((await database.query(`SELECT count(*) FROM "${model}" WHERE "status" = 'DRAFT'`)).rows[0].count);
      const extra = ((11 - count) % 10 + 10) % 10 || 10;
      for (let i = 0; i < extra; i++) {
        if (kind === "articles") await database.query(`INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, 'DRAFT', $3)`, [`issue75-last-${i}`, `末页文章${i}`, new Date(2000, 0, i + 1)]);
        else await database.query(`INSERT INTO "Project" ("id", "slug", "name", "description", "status", "updatedAt") VALUES ($1, $1, $2, '摘要', 'DRAFT', $3)`, [`issue75-last-${i}`, `末页作品${i}`, new Date(2000, 0, i + 1)]);
      }
      const lastPage = (count + extra + 9) / 10;
      const context = await browser.newContext();
      const separator = ownerCookie.indexOf("=");
      await context.addCookies([{ name: ownerCookie.slice(0, separator), value: ownerCookie.slice(separator + 1), url: origin }]);
      const page = await context.newPage();
      await page.goto(`${origin}/admin/${kind}?status=DRAFT&page=${lastPage}`);
      const row = page.getByRole("row", { name: new RegExp(kind === "articles" ? "末页文章0" : "末页作品0") });
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "永久删除" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
      await page.waitForURL((url) => url.searchParams.get("page") === (lastPage - 1 > 1 ? String(lastPage - 1) : null));
      assert.equal(new URL(page.url()).searchParams.get("status"), "DRAFT");
      await context.close();
      await database.query(`DELETE FROM "${model}" WHERE "id" LIKE 'issue75-last-%'`);
    }
  } finally {
    await browser.close();
    await database.query(`DELETE FROM "Article" WHERE "id" LIKE 'issue75-last-%'`);
    await database.query(`DELETE FROM "Project" WHERE "id" LIKE 'issue75-last-%'`);
    await database.end();
  }
});

test("站长列表按条件筛选后分页并保留地址", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  try {
    for (let i = 0; i < 12; i++) {
      await database.query('INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, \'DRAFT\', $3)', [`issue74-a-${i}`, `分页文章${i}`, new Date(2030, 0, i + 1)]);
      await database.query('INSERT INTO "Project" ("id", "slug", "name", "description", "status", "updatedAt") VALUES ($1, $1, $2, $3, \'DRAFT\', $4)', [`issue74-p-${i}`, `分页作品${i}`, "测试", new Date(2030, 0, i + 1)]);
    }
    for (const [kind, label] of [["articles", "分页文章"], ["projects", "分页作品"]]) {
      const headers = { cookie: ownerCookie };
      const first = await (await fetch(`${origin}/admin/${kind}?status=DRAFT&selection=UNFEATURED`, { headers })).text();
      const second = await (await fetch(`${origin}/admin/${kind}?status=DRAFT&selection=UNFEATURED&page=2`, { headers })).text();
      assert.match(first, new RegExp(`${label}11`));
      assert.doesNotMatch(first, new RegExp(`${label}0`));
      assert.match(second, new RegExp(`${label}0`));
      assert.doesNotMatch(second, new RegExp(`${label}11`));
    }
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const separator = ownerCookie.indexOf("=");
      await context.addCookies([{ name: ownerCookie.slice(0, separator), value: ownerCookie.slice(separator + 1), url: origin }]);
      const page = await context.newPage();
      for (const kind of ["articles", "projects"]) {
        await page.goto(`${origin}/admin/${kind}`);
        await page.locator("#admin-content-status").click();
        await page.getByRole("option", { name: "草稿" }).click();
        await page.waitForURL(/status=DRAFT/);
        await page.locator("#admin-content-featured").click();
        await page.getByRole("option", { name: "未设为首页精选" }).click();
        await page.waitForURL(/selection=UNFEATURED/);
        await page.getByRole("button", { name: "下一页" }).click();
        await page.waitForURL(/page=2/);
        await page.reload();
        assert.match(await page.locator("#admin-content-status").textContent(), /草稿/);
        assert.match(await page.locator("#admin-content-featured").textContent(), /未设为首页精选/);
        await page.goBack();
        await page.waitForURL((url) => !url.searchParams.has("page"));
        assert.match(await page.locator("#admin-content-status").textContent(), /草稿/);
      }
      await context.close();
    } finally {
      await browser.close();
    }
  } finally {
    await database.query('DELETE FROM "Article" WHERE "id" LIKE \'issue74-a-%\'');
    await database.query('DELETE FROM "Project" WHERE "id" LIKE \'issue74-p-%\'');
    await database.end();
  }
});

test("标签列表按 URL 分页，每页最多显示十条", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  try {
    for (let index = 0; index < 12; index++) {
      await database.query('INSERT INTO "Tag" ("id", "name") VALUES ($1, $2)', [`issue76-${index}`, `标签分页${String(index).padStart(2, "0")}`]);
    }
    const first = await fetch(`${origin}/admin/articles/tags?page=1`, { headers: { cookie: ownerCookie } });
    const firstBody = await first.text();
    const second = await fetch(`${origin}/admin/articles/tags?page=2`, { headers: { cookie: ownerCookie } });
    const secondBody = await second.text();
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.match(firstBody, /标签分页00/);
    assert.doesNotMatch(firstBody, /标签分页11/);
    assert.match(secondBody, /标签分页11/);
    assert.doesNotMatch(secondBody, /标签分页00/);
  } finally {
    await database.query('DELETE FROM "Tag" WHERE "id" LIKE $1', ['issue76-%']);
    await database.end();
  }
});

test("站长通过标签页面新增、改名和移除", async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addCookies([{ name: "better-auth.session_token", value: ownerCookie.slice("better-auth.session_token=".length), url: origin }]);
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/admin/articles/tags`);
    await page.getByRole("button", { name: "新增标签" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("标签名称").fill("工单76测试标签");
    await dialog.getByRole("button", { name: "新增标签" }).click();
    await page.getByText("标签已新增。").waitFor();
    const row = page.getByRole("row", { name: /工单76测试标签/ });
    await row.getByRole("button", { name: "改名" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("标签名称").fill("工单76已改名");
    await dialog.getByRole("button", { name: "保存名称" }).click();
    await page.getByText("标签名称已更新。").waitFor();
    await page.getByRole("row", { name: /工单76已改名/ }).getByRole("button", { name: "移除标签" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "移除标签" }).click();
    await page.getByText("标签已移除，关联文章仍保持公开。").waitFor();
    assert.equal(await page.getByRole("row", { name: /工单76已改名/ }).count(), 0);
  } finally {
    await browser.close();
  }
});

test("站长可以管理文章，并通过 Server Action 完成发布生命周期", async () => {
  assert.ok(ownerCookie, "集成数据库应提供站长测试会话");
  const headers = { cookie: ownerCookie };
  const listResponse = await fetch(`${origin}/admin/articles`, { headers });
  const list = await listResponse.text();

  assert.equal(listResponse.status, 200);
  assert.match(list, /文章管理/);

  const editorResponse = await fetch(`${origin}/admin/articles/new`, { headers });
  const editor = await editorResponse.text();

  assert.equal(editorResponse.status, 200);
  assert.match(editor, /保存草稿/);
  assert.match(editor, /发布文章/);
  assert.match(editor, /data-confirm="确认首次发布到 \/articles\/… 吗？"/);

  const invalidPublish = await submitArticleForm(
    "/admin/articles/new",
    editor,
    "publish",
    { title: "未完成时保留的标题", excerpt: "未完成时保留的摘要" },
  );
  const invalidPublishBody = await invalidPublish.text();
  assert.equal(
    invalidPublish.status,
    200,
    `表单响应异常：${invalidPublishBody.slice(0, 1000)}\n表单：${editor.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0].slice(0, 1600)}\nNext：${serverOutput.slice(-2000)}`,
  );
  const validation = invalidPublishBody;
  for (const missing of ["标题", "摘要", "正文语言", "正文", "文章网址"]) {
    assert.match(validation, new RegExp(missing));
  }
  assert.match(validation, /未完成时保留的标题/);
  assert.match(validation, /未完成时保留的摘要/);

  const draftResponse = await submitArticleForm(
    "/admin/articles/new",
    editor,
    "save",
    { title: "工单四十测试文章" },
  );
  const draftPath = redirectPath(draftResponse);
  assert.ok(draftPath?.startsWith("/admin/articles/"), "保存草稿后应进入文章编辑页");

  const draftEditorResponse = await fetch(`${origin}${draftPath}`, { headers });
  assert.equal(draftEditorResponse.status, 200);
  const draftEditor = await draftEditorResponse.text();
  assert.match(draftEditor, /保存草稿/);
  const failureDatabase = new Client({ connectionString: process.env.DATABASE_URL });
  await failureDatabase.connect();
  await failureDatabase.query(`ALTER TABLE "Article" ADD CONSTRAINT "article_save_test_failure" CHECK ("title" <> 'article-save-failure-test')`);
  try {
    const failedSaveResponse = await submitArticleForm(
      draftPath,
      draftEditor,
      "save",
      { title: "article-save-failure-test" },
    );
    const failedSaveBody = await failedSaveResponse.text();
    assert.equal(failedSaveResponse.status, 200);
    assert.match(failedSaveBody, /保存失败，请稍后重试/);
    assert.match(failedSaveBody, /article-save-failure-test/);
    const unchangedDraft = await failureDatabase.query(
      'SELECT "title" FROM "Article" WHERE "id" = $1',
      [draftPath.split("/").at(-1)],
    );
    assert.equal(unchangedDraft.rows[0]?.title, "工单四十测试文章");
  } finally {
    await failureDatabase.query(`ALTER TABLE "Article" DROP CONSTRAINT "article_save_test_failure"`);
    await failureDatabase.end();
  }

  const duplicateSlugResponse = await submitArticleForm(
    draftPath,
    draftEditor,
    "publish",
    {
      title: "工单四十测试文章",
      excerpt: "用于验证失败后保留表单。",
      bodyLanguage: "zh",
      body: "## 发布正文\n\n正文中的测试内容。",
      slug: "published-article",
    },
  );
  const duplicateSlugBody = await duplicateSlugResponse.text();
  assert.equal(duplicateSlugResponse.status, 200);
  assert.match(duplicateSlugBody, /这个网址已被其他文章使用/);
  assert.match(duplicateSlugBody, /工单四十测试文章/);

  const slug = `issue-40-${Date.now()}`;
  const publishedResponse = await submitArticleForm(
    draftPath,
    draftEditor,
    "publish",
    {
      title: "工单四十测试文章",
      excerpt: "用于验证公开发布和撤下恢复。",
      bodyLanguage: "zh",
      body: "## 发布正文\n\n正文中的测试内容。",
      slug,
    },
  );
  const publishedResponseBody = await publishedResponse.text();
  assert.equal(publishedResponse.status, 200);
  assert.match(publishedResponseBody, /文章已发布/);
  const publishedPath = draftPath;

  const firstPublicResponse = await fetch(`${origin}/zh/articles/${slug}`);
  assert.equal(firstPublicResponse.status, 200);
  assert.match(await firstPublicResponse.text(), /发布正文/);
  const firstListResponse = await fetch(`${origin}/zh/articles`);
  assert.match(await firstListResponse.text(), /工单四十测试文章/);

  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  const firstPublication = await database.query(
    'SELECT "firstPublishedAt" FROM "Article" WHERE "slug" = $1',
    [slug],
  );
  const firstPublishedAt = firstPublication.rows[0]?.firstPublishedAt;
  assert.ok(firstPublishedAt instanceof Date, "首次发布应记录时间");
  await database.end();

  const publishedEditorResponse = await fetch(`${origin}${publishedPath}`, { headers });
  const publishedEditor = await publishedEditorResponse.text();
  assert.match(publishedEditor, /保存并立即公开/);
  assert.match(publishedEditor, /data-confirm="保存后文章将立即更新到公开页面/);
  assert.match(publishedEditor, /撤下文章/);
  assert.match(publishedEditor, /data-confirm="撤下后文章会从公开列表和收录入口移除/);
  assert.doesNotMatch(publishedEditor, /name="intent" value="publish"/);

  const updatedTitle = "工单四十测试文章已更新";
  const savedPublishedResponse = await submitArticleForm(
    publishedPath,
    publishedEditor,
    "save",
    { title: updatedTitle, excerpt: "已更新的公开摘要。" },
  );
  const savedPublishedBody = await savedPublishedResponse.text();
  assert.equal(savedPublishedResponse.status, 200);
  assert.match(savedPublishedBody, /文章已保存/);
  const savedPublishedEditorResponse = await fetch(`${origin}${publishedPath}`, { headers });
  const savedPublishedEditor = await savedPublishedEditorResponse.text();
  assert.match(savedPublishedEditor, /已发布/);
  assert.match(savedPublishedEditor, new RegExp(updatedTitle));
  const savedPublicResponse = await fetch(`${origin}/zh/articles/${slug}`);
  assert.equal(savedPublicResponse.status, 200);
  const savedPublicBody = await savedPublicResponse.text();
  assert.match(savedPublicBody, new RegExp(updatedTitle));
  assert.match(savedPublicBody, /已更新的公开摘要/);

  const changedSlug = await submitArticleForm(
    publishedPath,
    savedPublishedEditor,
    "save",
    { slug: `${slug}-changed` },
  );
  assert.equal(changedSlug.status, 200);
  assert.match(await changedSlug.text(), /文章发布后网址固定/);

  const withdrawnResponse = await submitArticleForm(publishedPath, savedPublishedEditor, "withdraw");
  const withdrawnBody = await withdrawnResponse.text();
  assert.equal(withdrawnResponse.status, 200);
  assert.match(withdrawnBody, /文章已撤下/);
  for (const locale of ["zh", "en"]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await fetch(`${origin}/${locale}/articles/${slug}`, { method });
      const body = method === "GET" ? await response.text() : "";
      assert.equal(response.status, 404, `${method} ${locale}/articles/${slug} 应返回 404；收到 ${response.status}\n${serverOutput.slice(-4_000)}`);
      if (method === "GET") {
        assert.match(body, locale === "zh" ? /文章不存在/ : /Article not found/);
        assert.doesNotMatch(body, /工单四十测试文章|发布正文/);
      }
    }
    const withdrawnListResponse = await fetch(`${origin}/${locale}/articles`);
    assert.equal(withdrawnListResponse.status, 200);
    assert.doesNotMatch(await withdrawnListResponse.text(), /工单四十测试文章/);
  }

  const withdrawnEditorResponse = await fetch(`${origin}${publishedPath}`, { headers });
  const withdrawnEditor = await withdrawnEditorResponse.text();
  assert.match(withdrawnEditor, /重新发布/);
  const republishResponse = await submitArticleForm(
    publishedPath,
    withdrawnEditor,
    "publish",
  );
  const republishBody = await republishResponse.text();
  assert.equal(republishResponse.status, 200);
  assert.match(republishBody, /文章已发布/);

  const republishedResponse = await fetch(`${origin}/en/articles/${slug}`);
  assert.equal(republishedResponse.status, 200);
  const republished = await republishedResponse.text();
  assert.match(republished, new RegExp(updatedTitle));
  const republishedListResponse = await fetch(`${origin}/en/articles`);
  assert.match(await republishedListResponse.text(), new RegExp(updatedTitle));

  const confirmation = new Client({ connectionString: process.env.DATABASE_URL });
  await confirmation.connect();
  const finalRecord = await confirmation.query(
    'SELECT "firstPublishedAt", "status", "title" FROM "Article" WHERE "slug" = $1',
    [slug],
  );
  await confirmation.end();
  assert.equal(finalRecord.rows[0]?.status, "PUBLISHED");
  assert.equal(finalRecord.rows[0]?.title, updatedTitle);
  assert.equal(finalRecord.rows[0]?.firstPublishedAt?.toISOString(), firstPublishedAt.toISOString());

  const resultPath = process.env.TEST_ARTICLE_ACTION_RESULT;
  if (resultPath) {
    await writeFile(resultPath, JSON.stringify({ slug, articleId: publishedPath.split("/").at(-1) }));
  }
});

test("删除文章中间页内容时保留页码和筛选", async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [kind, model] of [["articles", "Article"]]) {
      const count = Number((await database.query(`SELECT count(*) FROM "${model}" WHERE "status" = 'DRAFT'`)).rows[0].count);
      const extra = 21 - count % 10;
      for (let i = 0; i < extra; i++) {
        if (kind === "articles") await database.query(`INSERT INTO "Article" ("id", "title", "status", "updatedAt") VALUES ($1, $2, 'DRAFT', $3)`, [`issue72-middle-${i}`, `中间页文章${i}`, new Date(2100, 0, i + 1)]);
        else await database.query(`INSERT INTO "Project" ("id", "slug", "name", "description", "status", "updatedAt") VALUES ($1, $1, $2, '摘要', 'DRAFT', $3)`, [`issue72-middle-${i}`, `中间页作品${i}`, new Date(2100, 0, i + 1)]);
      }
      const context = await browser.newContext();
      const separator = ownerCookie.indexOf("=");
      await context.addCookies([{ name: ownerCookie.slice(0, separator), value: ownerCookie.slice(separator + 1), url: origin }]);
      const page = await context.newPage();
      await page.goto(`${origin}/admin/${kind}?status=DRAFT&selection=UNFEATURED&page=2`);
      const row = page.getByRole("row", { name: kind === "articles" ? /中间页文章/ : /中间页作品/ }).first();
      const title = await row.getByRole("rowheader").innerText();
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "永久删除" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "确认删除" }).click();
      await page.getByRole("alertdialog").waitFor({ state: "hidden" });
      await page.getByRole("rowheader", { name: title, exact: true }).waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).searchParams.get("page"), "2");
      assert.equal(new URL(page.url()).searchParams.get("status"), "DRAFT");
      assert.equal(new URL(page.url()).searchParams.get("selection"), "UNFEATURED");
      await context.close();
      await database.query(`DELETE FROM "${model}" WHERE "id" LIKE 'issue72-middle-%'`);
    }
  } finally {
    await browser.close();
    await database.query(`DELETE FROM "Article" WHERE "id" LIKE 'issue72-middle-%'`);
    await database.query(`DELETE FROM "Project" WHERE "id" LIKE 'issue72-middle-%'`);
    await database.end();
  }
});
