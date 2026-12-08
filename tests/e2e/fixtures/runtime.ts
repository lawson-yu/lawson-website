import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

export const SESSION_COOKIE_NAME = "better-auth.session_token";

export interface SessionAuth {
  cookieHeader: string;
  cookieValue: string;
  playwrightCookie: (origin: string) => {
    name: string;
    value: string;
    url: string;
    httpOnly: boolean;
  };
}

export interface StartNextServerOptions {
  commandArgs: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  origin: string;
  readyPath?: string;
  timeoutMs?: number;
  label?: string;
}

export interface RunningNextServer {
  getOutput: () => string;
  stop: () => Promise<void>;
}

/**
 * 预留一个本地回环空闲 TCP 端口并在释放后返回端口号。
 */
export async function reservePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolvePromise, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = listener.address();
  await new Promise<void>((resolvePromise, reject) => {
    listener.close((error) => (error ? reject(error) : resolvePromise()));
  });
  if (!address || typeof address === "string") {
    throw new Error("无法分配本地测试端口");
  }
  return address.port;
}

/**
 * 向独立进程组发送信号，并在某些环境下回退系统 `/bin/kill`。
 */
export function signalProcessGroup(child: ChildProcess | undefined, signal: NodeJS.Signals): void {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return;
    if (code === "EPERM") {
      try {
        execFileSync("/bin/kill", ["-s", signal, `-${child.pid}`], { stdio: "ignore" });
      } catch (fallbackError) {
        const status = (fallbackError as { status?: number }).status;
        const fallbackCode = (fallbackError as { code?: string }).code;
        if (status !== 1 && fallbackCode !== "ESRCH") {
          console.error(`停止 Next.js 进程组失败：${String(fallbackError)}`);
        }
      }
      return;
    }
    throw error;
  }
}

/**
 * 优雅关闭子进程组：先发送 SIGTERM 等待退出，超时后强制 SIGKILL。
 */
export async function stopServerProcess(
  child: ChildProcess | undefined,
  exitPromise?: Promise<unknown>,
): Promise<void> {
  if (!child) return;
  if (child.exitCode !== null) {
    signalProcessGroup(child, "SIGKILL");
    return;
  }
  const exited = exitPromise ?? once(child, "exit");
  signalProcessGroup(child, "SIGTERM");
  await Promise.race([exited, delay(5_000)]);
  signalProcessGroup(child, "SIGKILL");
  if (child.exitCode === null) {
    await Promise.race([exited, delay(2_000)]);
  }
}

/**
 * 启动独立进程组中的 Next.js 服务并轮询就绪路径直到返回 HTTP 200。
 */
export async function startNextServerProcess(
  options: StartNextServerOptions,
): Promise<RunningNextServer> {
  let output = "";
  const child = spawn(process.execPath, options.commandArgs, {
    cwd: options.cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: options.env,
  });
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });

  let serverError: Error | undefined;
  const exitPromise = new Promise<{ code?: number | null; signal?: NodeJS.Signals | null; error?: Error }>(
    (resolvePromise) => {
      child.once("exit", (code, signal) => resolvePromise({ code, signal }));
      child.once("error", (error) => {
        serverError = error;
        resolvePromise({ error });
      });
    },
  );

  const stop = () => stopServerProcess(child, exitPromise);
  const label = options.label ?? "Next.js";
  const readyUrl = `${options.origin}${options.readyPath ?? "/api/health"}`;
  const deadline = Date.now() + (options.timeoutMs ?? 90_000);

  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null || serverError) {
        throw new Error(
          serverError
            ? `${label} 子进程启动失败：${serverError.message}\n${output}`
            : `${label} 提前退出（code=${child.exitCode}）：\n${output}`,
        );
      }
      try {
        const response = await fetch(readyUrl);
        if (response.status === 200) {
          return {
            getOutput: () => output,
            stop,
          };
        }
      } catch {
        // 服务尚在监听启动中，继续轮询。
      }
      await delay(250);
    }
    throw new Error(`${label} 启动超时：\n${output}`);
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}

/**
 * 使用 Better Auth 约定对会话 token 做 HMAC-SHA256 签名并按 Cookie 值编码。
 */
export function signSessionCookieValue(token: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

/**
 * 构造可用于服务端请求头与 Playwright 上下文注入的签名会话凭据。
 */
export function createSessionAuth(token: string, secret: string): SessionAuth {
  const cookieValue = signSessionCookieValue(token, secret);
  return {
    cookieHeader: `${SESSION_COOKIE_NAME}=${cookieValue}`,
    cookieValue,
    playwrightCookie(origin: string) {
      return {
        name: SESSION_COOKIE_NAME,
        value: cookieValue,
        url: origin,
        httpOnly: true,
      };
    },
  };
}
