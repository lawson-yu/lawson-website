import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}

test("Caddy 仅代理统计路径并去除敏感请求头", { timeout: 30_000 }, async (t) => {
  const binary = process.env.TEST_CADDY_BIN;
  assert.ok(binary, "请设置 TEST_CADDY_BIN 指向本地 Caddy 可执行文件");
  const directory = await mkdtemp(join(tmpdir(), "lawson-106-caddy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const upstream = http.createServer((request, response) => {
    requests.push({ url: request.url, headers: request.headers });
    response.end("隔离统计上游");
  });
  const app = http.createServer((_request, response) => response.end("隔离站点"));
  const upstreamPort = await listen(upstream);
  const appPort = await listen(app);
  t.after(() => { upstream.close(); app.close(); });
  const reservation = http.createServer();
  const port = await listen(reservation);
  await new Promise((resolve) => reservation.close(resolve));
  const original = await readFile("caddy/Caddyfile", "utf8");
  const config = original.replace("{$APP_DOMAIN::80}", `http://127.0.0.1:${port}`)
    .replaceAll("https://cloud.umami.is", `http://127.0.0.1:${upstreamPort}`)
    .replaceAll("https://gateway.umami.is", `http://127.0.0.1:${upstreamPort}`)
    .replace("app:3000", `127.0.0.1:${appPort}`);
  const configFile = join(directory, "Caddyfile");
  await writeFile(configFile, `{\n admin off\n}\n${config}`);
  const caddy = spawn(binary, ["run", "--config", configFile], {
    env: { ...process.env, XDG_CONFIG_HOME: directory, XDG_DATA_HOME: directory }, stdio: "ignore",
  });
  t.after(async () => {
    if (caddy.exitCode === null && caddy.signalCode === null) {
      const exited = once(caddy, "exit");
      caddy.kill("SIGTERM");
      await exited;
    }
  });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {}
    await delay(100);
  }
  assert.ok(ready, "Caddy 未启动");
  const headers = { referer: `${origin}/zh?search=secret`, cookie: "session=secret", authorization: "secret" };
  assert.equal(await (await fetch(`${origin}/analytics/script.js`, { headers })).text(), "隔离统计上游");
  assert.equal(await (await fetch(`${origin}/api/send`, { method: "POST", headers, body: "{}" })).text(), "隔离统计上游");
  assert.equal(await (await fetch(`${origin}/unrelated`)).text(), "隔离站点");
  assert.deepEqual(requests.map((request) => request.url), ["/script.js", "/api/send"]);
  for (const request of requests) {
    assert.equal(request.headers.referer, undefined);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.authorization, undefined);
    assert.ok(request.headers["x-forwarded-for"]);
  }
});
