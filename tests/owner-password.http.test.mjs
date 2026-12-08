import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { verifyPassword } from "better-auth/crypto";
import { chromium } from "playwright";
import pg from "pg";

const dir = mkdtempSync(join(tmpdir(), "lawson-103-"));
const project = `lawson-103-${randomUUID().slice(0, 8)}`;
const compose = join(dir, "compose.yaml");
writeFileSync(compose, `services:\n  postgres:\n    image: postgres:18-alpine\n    environment:\n      POSTGRES_USER: test\n      POSTGRES_PASSWORD: test\n      POSTGRES_DB: test\n    ports:\n      - "127.0.0.1::5432"\n    healthcheck:\n      test: [CMD-SHELL, "pg_isready -U test -d test"]\n      interval: 1s\n      timeout: 1s\n      retries: 20\n`);
const dockerArgs = ["compose", "-p", project, "-f", compose];
let server;
let output = "";
let origin;
let env;
const tsconfig = `.issue-103-${project}.json`;
function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", timeout: 60000, ...options });
}
async function port() {
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const value = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return value;
}
function password(value) {
  return run("node", ["scripts/owner-password.mjs"], { env, input: `${value}\n` });
}
async function request(path, body, cookie) {
  return fetch(`${origin}${path}`, { method: "POST", headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body), redirect: "manual" });
}
before(async () => {
  run("docker", [...dockerArgs, "up", "-d", "--wait"]);
  const address = run("docker", [...dockerArgs, "port", "postgres", "5432"]).trim();
  origin = `http://127.0.0.1:${await port()}`;
  writeFileSync(tsconfig, readFileSync("tsconfig.json"));
  env = { ...process.env, DATABASE_URL: `postgresql://test:test@${address}/test`, BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: "issue-103-test-secret-at-least-32-characters", ADMIN_EMAILS: "owner-103@example.test", GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test", NEXT_TELEMETRY_DISABLED: "1", TEST_NEXT_DIST_DIR: `.next/${project}`, TEST_NEXT_TSCONFIG_PATH: tsconfig };
  run("pnpm", ["exec", "prisma", "migrate", "deploy"], { env });
  server = spawn("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", new URL(origin).port], { env });
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) throw new Error(output);
    try { if ((await fetch(`${origin}/api/auth/get-session`)).ok) return; } catch {}
    await delay(250);
  }
  throw new Error(`服务器启动超时：${output}`);
});
after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), delay(5000)]);
    if (server.exitCode === null) server.kill("SIGKILL");
  }
  try { run("docker", [...dockerArgs, "down", "-v"]); } finally { rmSync(dir, { recursive: true, force: true }); rmSync(tsconfig, { force: true }); rmSync(`.next/${project}`, { recursive: true, force: true }); }
});
test("服务器初始化站长密码后可登录后台，重设使旧密码失效并可退出", async () => {
  password("first-password-103");
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  const stored = await db.query("SELECT password FROM account WHERE \"providerId\" = $1", ["credential"]);
  assert.equal(stored.rowCount, 1);
  assert.ok(stored.rows[0].password && !stored.rows[0].password.includes("first-password-103"));
  await db.end();
  let res = await request("/api/auth/sign-in/email", { email: "owner-103@example.test", password: "first-password-103" });
  assert.equal(res.status, 200, await res.text());
  let cookie = res.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(`${origin}/admin`, { headers: { cookie }, redirect: "manual" })).status, 200);
  password("second-password-103");
  assert.notEqual((await fetch(`${origin}/admin`, { headers: { cookie }, redirect: "manual" })).status, 200);
  res = await request("/api/auth/sign-in/email", { email: "owner-103@example.test", password: "first-password-103" });
  assert.notEqual(res.status, 200);
  res = await request("/api/auth/sign-in/email", { email: "owner-103@example.test", password: "second-password-103" });
  assert.equal(res.status, 200, await res.text());
  cookie = res.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/auth/sign-out", {}, cookie)).status, 200);
  assert.notEqual((await fetch(`${origin}/admin`, { headers: { cookie }, redirect: "manual" })).status, 200);
});

test("匿名访问后台可看到邮箱密码登录表单，错误密码不会登录", async () => {
  const response = await fetch(`${origin}/admin`);
  assert.match(new URL(response.url).pathname, /^\/admin-login$/);
  const html = await response.text();
  assert.match(html, /type="email"/);
  assert.match(html, /type="password"/);
  assert.notEqual((await request("/api/auth/sign-in/email", { email: "owner-103@example.test", password: "wrong-password" })).status, 200);
});


test("登录表单能进入后台并保存站点设置", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${origin}/admin`);
    await page.getByLabel("邮箱").fill("owner-103@example.test");
    await page.getByLabel("密码").fill("second-password-103");
    await page.getByRole("button", { name: "登录" }).click();
    await page.waitForURL(`${origin}/admin`);
    await page.locator("#hero-introduction").fill("站长登录测试介绍");
    await page.locator("#hero-introduction-en").fill("Owner login test");
    await page.getByRole("button", { name: /保存/ }).first().click();
    await page.getByText("已保存，首页内容已更新。").waitFor();
    await page.reload();
    assert.equal(await page.locator("#hero-introduction").inputValue(), "站长登录测试介绍");
  } finally { await browser.close(); }
});

test("匿名和非站长会话不能读取或提交后台", async () => {
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('visitor-103', '访客', 'visitor@example.test', true, NOW(), NOW())`);
  await db.query(`INSERT INTO session (id, token, "userId", "expiresAt", "createdAt", "updatedAt") VALUES ('session-103', 'visitor-token-103', 'visitor-103', NOW() + interval '1 day', NOW(), NOW())`);
  await db.end();
  const signature = createHmac("sha256", env.BETTER_AUTH_SECRET).update("visitor-token-103").digest("base64");
  const cookie = `better-auth.session_token=${encodeURIComponent(`visitor-token-103.${signature}`)}`;
  const sessionResponse = await fetch(`${origin}/api/auth/get-session`, { headers: { cookie } });
  assert.equal(await sessionResponse.json(), null);
  for (const [headers, expected] of [[{}, 307], [{ cookie }, 404]]) {
    const read = await fetch(`${origin}/admin`, { headers, redirect: "manual" });
    assert.equal(read.status, expected);
    const write = await fetch(`${origin}/admin`, { method: "POST", headers: { ...headers, origin }, body: new FormData(), redirect: "manual" });
    assert.equal(write.status, expected);
  }
});

test("旧访客会话仍可匿名阅读，账号保留待核对", async () => {
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`INSERT INTO "Article" (id, slug, title, excerpt, body, "bodyLanguage", status, "firstPublishedAt", "updatedAt") VALUES ('article-104', 'article-104', '旧记录文章', '摘要', '正文', 'zh', 'PUBLISHED', NOW(), NOW())`);
    await db.query(`INSERT INTO "Project" (id, slug, name, description, type, body, "contentLanguage", status, "firstPublishedAt", "updatedAt") VALUES ('project-104', 'project-104', '旧记录作品', '摘要', '应用', '正文', 'zh', 'PUBLISHED', NOW(), NOW())`);
    const signature = createHmac("sha256", env.BETTER_AUTH_SECRET).update("visitor-token-103").digest("base64");
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext();
      await context.addCookies([{ name: "better-auth.session_token", value: `visitor-token-103.${signature}`, url: origin }]);
      const page = await context.newPage();
      for (const path of ["/zh/articles/article-104", "/zh/projects/project-104"]) {
        assert.equal((await page.goto(`${origin}${path}`)).status(), 200);
        assert.equal(await page.getByRole("button", { name: /Google|登录/ }).count(), 0);
      }
      await page.waitForTimeout(500);
    } finally { await browser.close(); }
    assert.equal((await db.query(`SELECT count(*)::int AS count FROM "user" WHERE id = 'visitor-103'`)).rows[0].count, 1);
  } finally { await db.end(); }
});

test("公开注册、找回密码和 Google 登录不可用，错误尝试受到限制", async () => {
  for (const path of ["/api/auth/sign-up/email", "/api/auth/request-password-reset", "/api/auth/reset-password"]) {
    const res = await request(path, { email: "visitor@example.test", password: "password-103", name: "visitor" });
    assert.notEqual(res.status, 200, path);
  }
  const google = await request("/api/auth/sign-in/social", { provider: "google", callbackURL: "/" });
  assert.notEqual(google.status, 200, await google.text());
  assert.notEqual((await request("/api/auth/sign-in/email", { email: "visitor@example.test", password: "second-password-103" })).status, 200);
  let limited = false;
  for (let i = 0; i < 8; i++) {
    const res = await request("/api/auth/sign-in/email", { email: "owner-103@example.test", password: "wrong-password" });
    if (res.status === 429) { limited = true; break; }
  }
  assert.equal(limited, true);
});

test("交互式 TTY 输入站长密码不会明文回显且可用该密码登录", async () => {
  const ttyPassword = "tty-secret-password-103";
  const ptyScript = `
import os, pty, select, subprocess, sys, time

master, slave = pty.openpty()
proc = subprocess.Popen(
    ["node", "scripts/owner-password.mjs", "owner-103@example.test"],
    stdin=slave, stdout=slave, stderr=slave, close_fds=True
)
os.close(slave)

out = b""
sent = False
deadline = time.time() + 30
while time.time() < deadline:
    r, _, _ = select.select([master], [], [], 0.2)
    if master in r:
        try:
            chunk = os.read(master, 4096)
            if not chunk:
                break
            out += chunk
            if not sent and "输入站长密码".encode("utf-8") in out:
                time.sleep(0.1)
                os.write(master, (sys.argv[1] + "\\r").encode("utf-8"))
                sent = True
        except OSError:
            break
    if proc.poll() is not None and not r:
        break

os.close(master)
rc = proc.wait()
sys.stdout.buffer.write(out)
sys.exit(rc)
`;
  const outputText = execFileSync("python3", ["-c", ptyScript, ttyPassword], {
    env,
    encoding: "utf8",
    timeout: 60000,
  });
  assert.match(outputText, /输入站长密码：/);
  assert.match(outputText, /站长密码已设置，现有会话已退出。/);
  assert.equal(outputText.includes(ttyPassword), false, `PTY 输出不应包含明文密码：${outputText}`);
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    const stored = await db.query('SELECT password FROM account WHERE "providerId" = $1', ["credential"]);
    assert.equal(stored.rowCount, 1);
    assert.equal(await verifyPassword({ hash: stored.rows[0].password, password: ttyPassword }), true);
    assert.equal(await verifyPassword({ hash: stored.rows[0].password, password: "second-password-103" }), false);
  } finally {
    await db.end();
  }
});
