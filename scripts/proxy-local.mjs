import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROD_LISTEN_PLACEHOLDER = "{$APP_DOMAIN::80}";
const PROD_UPSTREAM_HOST = "app:3000";
const LOCAL_PORT = 8080;
const LOCAL_LISTEN = `:${LOCAL_PORT}`;
const LOCAL_UPSTREAM = "host.docker.internal:3000";

function defaultContainerName() {
  return `lawson-website-proxy-${process.pid}`;
}

/**
 * 将生产 Caddyfile 转换为本地同域代理测试配置。
 */
export function transformCaddyfileForLocalProxy(source) {
  if (!source.includes(PROD_LISTEN_PLACEHOLDER)) {
    throw new Error(`生产 Caddyfile 缺少预期的监听占位符：${PROD_LISTEN_PLACEHOLDER}`);
  }
  if (!source.includes(PROD_UPSTREAM_HOST)) {
    throw new Error(`生产 Caddyfile 缺少预期的上游地址：${PROD_UPSTREAM_HOST}`);
  }

  return source
    .replaceAll(PROD_LISTEN_PLACEHOLDER, LOCAL_LISTEN)
    .replaceAll(PROD_UPSTREAM_HOST, LOCAL_UPSTREAM);
}

/**
 * 生成启动临时 caddy:alpine 容器的 Docker 参数列表。
 */
export function buildDockerProxyArgs(
  caddyfilePath,
  { containerName = defaultContainerName() } = {},
) {
  return [
    "run",
    "--rm",
    "--name",
    containerName,
    "-p",
    `${LOCAL_PORT}:${LOCAL_PORT}`,
    "--add-host=host.docker.internal:host-gateway",
    "-v",
    `${caddyfilePath}:/etc/caddy/Caddyfile:ro`,
    "caddy:alpine",
  ];
}

function runLocalProxy() {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const source = readFileSync(join(root, "caddy/Caddyfile"), "utf8");
  const localConfig = transformCaddyfileForLocalProxy(source);
  const tempDir = mkdtempSync(join(tmpdir(), "lawson-proxy-local-"));
  const tempCaddyfile = join(tempDir, "Caddyfile");
  const containerName = defaultContainerName();
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    rmSync(tempDir, { recursive: true, force: true });
  };

  try {
    writeFileSync(tempCaddyfile, localConfig, "utf8");
    const args = buildDockerProxyArgs(tempCaddyfile, { containerName });
    console.log(`正在通过 Docker 启动本地 Caddy 同域代理（http://localhost:${LOCAL_PORT} -> ${LOCAL_UPSTREAM}）...`);
    const child = spawn("docker", args, { stdio: "inherit" });

    const forwardSignal = (signal) => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
        try {
          execFileSync("docker", ["rm", "-f", containerName], { stdio: "ignore" });
        } catch {
          // 容器已退出时忽略清理异常。
        }
      }
    };

    process.once("SIGINT", () => forwardSignal("SIGINT"));
    process.once("SIGTERM", () => forwardSignal("SIGTERM"));

    child.once("error", (error) => {
      cleanup();
      console.error(`启动本地 Caddy 代理失败：${error.message}`);
      process.exitCode = 1;
    });

    child.once("exit", (code, signal) => {
      cleanup();
      if (signal) {
        process.exitCode = 0;
        return;
      }
      process.exitCode = code ?? 0;
    });
  } catch (error) {
    cleanup();
    throw error;
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runLocalProxy();
}
