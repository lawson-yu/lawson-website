import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  buildDockerProxyArgs,
  transformCaddyfileForLocalProxy,
} from "../../scripts/proxy-local.mjs";

const root = process.cwd();

describe("本地 Caddy 代理脚本", () => {
  test("transformCaddyfileForLocalProxy 将监听端口与上游替换为本地代理配置并保留 Umami 规则", () => {
    const productionCaddyfile = readFileSync(join(root, "caddy/Caddyfile"), "utf8");
    const localCaddyfile = transformCaddyfileForLocalProxy(productionCaddyfile);

    expect(localCaddyfile).toMatch(/^:8080 \{/m);
    expect(localCaddyfile).not.toMatch(/\{\$APP_DOMAIN::80\}/);
    expect(localCaddyfile).toMatch(/reverse_proxy host\.docker\.internal:3000/);
    expect(localCaddyfile).not.toMatch(/reverse_proxy app:3000/);
    expect(localCaddyfile).toMatch(/handle \/analytics\/script\.js \{/);
    expect(localCaddyfile).toMatch(/reverse_proxy https:\/\/cloud\.umami\.is/);
    expect(localCaddyfile).toMatch(/handle \/api\/send \{/);
    expect(localCaddyfile).toMatch(/reverse_proxy https:\/\/gateway\.umami\.is/);
    expect(localCaddyfile).toMatch(/header_up -Referer/);
    expect(localCaddyfile).toMatch(/header_up -Cookie/);
    expect(localCaddyfile).toMatch(/header_up -Authorization/);
  });

  test("transformCaddyfileForLocalProxy 在缺少生产占位或上游地址时抛出异常", () => {
    expect(() =>
      transformCaddyfileForLocalProxy(":80 {\n  reverse_proxy app:3000\n}\n"),
    ).toThrow(/APP_DOMAIN/);
    expect(() =>
      transformCaddyfileForLocalProxy("{$APP_DOMAIN::80} {\n  reverse_proxy other:3000\n}\n"),
    ).toThrow(/app:3000/);
  });

  test("buildDockerProxyArgs 生成正确的 caddy:alpine 容器运行参数", () => {
    const args = buildDockerProxyArgs("/tmp/test-caddy/Caddyfile", { containerName: "test-proxy" });

    expect(args).toEqual([
      "run",
      "--rm",
      "--name",
      "test-proxy",
      "-p",
      "8080:8080",
      "--add-host=host.docker.internal:host-gateway",
      "-v",
      "/tmp/test-caddy/Caddyfile:/etc/caddy/Caddyfile:ro",
      "caddy:alpine",
    ]);
  });

  test("proxy-local 脚本启动时读取生产 Caddyfile 生成临时配置传给 Docker 并在退出后清理", () => {
    const binDir = mkdtempSync(join(tmpdir(), "lawson-proxy-local-bin-"));
    try {
      const capturedConfigPath = join(binDir, "captured-Caddyfile");
      const capturedArgsPath = join(binDir, "captured-args.txt");
      const mountedConfigPathFile = join(binDir, "mounted-path.txt");
      const fakeDocker = join(binDir, "docker");

      writeFileSync(
        fakeDocker,
        `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(capturedArgsPath)}, JSON.stringify(args));
const volumeIndex = args.indexOf("-v");
const volumeSpec = args[volumeIndex + 1];
const hostPath = volumeSpec.split(":")[0];
fs.writeFileSync(${JSON.stringify(mountedConfigPathFile)}, hostPath);
fs.copyFileSync(hostPath, ${JSON.stringify(capturedConfigPath)});
`,
      );
      chmodSync(fakeDocker, 0o755);

      const originalCaddyfile = readFileSync(join(root, "caddy/Caddyfile"), "utf8");
      const result = spawnSync(process.execPath, [join(root, "scripts/proxy-local.mjs")], {
        cwd: root,
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` },
        encoding: "utf8",
      });

      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(join(root, "caddy/Caddyfile"), "utf8")).toBe(originalCaddyfile);

      const mountedPath = readFileSync(mountedConfigPathFile, "utf8");
      expect(existsSync(mountedPath), "临时 Caddyfile 目录应在退出后被清理").toBe(false);

      const capturedCaddyfile = readFileSync(capturedConfigPath, "utf8");
      expect(capturedCaddyfile).toMatch(/^:8080 \{/m);
      expect(capturedCaddyfile).toMatch(/reverse_proxy host\.docker\.internal:3000/);

      const capturedArgs = JSON.parse(readFileSync(capturedArgsPath, "utf8")) as string[];
      expect(capturedArgs).toContain("caddy:alpine");
      expect(capturedArgs).toContain("8080:8080");
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  });
});
