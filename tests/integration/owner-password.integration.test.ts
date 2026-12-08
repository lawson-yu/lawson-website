import { execFileSync } from "node:child_process";
import { verifyPassword } from "better-auth/crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PRISMA_BIN } from "../isolated-next-project.mjs";
import { startTempPostgres, type TempPostgresHandle } from "./postgres-fixture";

const OWNER_EMAIL = "owner-103@example.test";

describe("站长密码初始化、重设与 TTY 无回显集成测试", () => {
  let handle: TempPostgresHandle;
  let db: Client;
  let env: NodeJS.ProcessEnv;

  beforeAll(async () => {
    handle = startTempPostgres({
      dirPrefix: "lawson-owner-password-",
      projectPrefix: "lawson-owner-password",
      commandTimeoutMs: 60_000,
    });
    env = {
      ...handle.env,
      DATABASE_URL: handle.databaseUrl,
      ADMIN_EMAILS: OWNER_EMAIL,
    };
    execFileSync(PRISMA_BIN(handle.root), ["migrate", "deploy"], {
      ...handle.execOptions,
      env,
    });
    db = new Client({ connectionString: handle.databaseUrl });
    await db.connect();
  });

  afterAll(async () => {
    try {
      await db?.end();
    } finally {
      await handle?.cleanup();
    }
  });

  test("初始化仅保存密码哈希、非白名单被拒绝、重设吊销既有会话并使旧密码失效", async () => {
    // 非白名单邮箱直接拒绝
    expect(() =>
      execFileSync("node", ["scripts/owner-password.mjs", "visitor@example.test"], {
        ...handle.execOptions,
        env,
        input: "password-not-allowed\n",
      }),
    ).toThrow();

    // 初始化站长密码（单白名单可省略邮箱参数）
    execFileSync("node", ["scripts/owner-password.mjs"], {
      ...handle.execOptions,
      env,
      input: "first-password-103\n",
    });

    const stored = await db.query<{ userId: string; password: string }>(
      `SELECT "userId", password FROM account WHERE "providerId" = $1`,
      ["credential"],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0].password).toBeTruthy();
    expect(stored.rows[0].password).not.toContain("first-password-103");
    expect(
      await verifyPassword({ hash: stored.rows[0].password, password: "first-password-103" }),
    ).toBe(true);

    // 写入一条站长现有会话，重设密码后应被吊销
    const ownerId = stored.rows[0].userId;
    await db.query(
      `INSERT INTO session (id, token, "userId", "expiresAt", "updatedAt")
       VALUES ('owner-session-1', 'owner-token-1', $1, now() + interval '1 day', now())`,
      [ownerId],
    );

    execFileSync("node", ["scripts/owner-password.mjs", OWNER_EMAIL], {
      ...handle.execOptions,
      env,
      input: "second-password-103\n",
    });

    const sessionsAfterReset = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM session WHERE "userId" = $1`,
      [ownerId],
    );
    expect(sessionsAfterReset.rows[0].n).toBe(0);

    const updatedHash = (
      await db.query<{ password: string }>(
        `SELECT password FROM account WHERE "providerId" = $1 AND "userId" = $2`,
        ["credential", ownerId],
      )
    ).rows[0].password;
    expect(await verifyPassword({ hash: updatedHash, password: "first-password-103" })).toBe(false);
    expect(await verifyPassword({ hash: updatedHash, password: "second-password-103" })).toBe(true);
  });

  test("交互式 TTY 输入站长密码不会明文回显且新密码哈希生效", async () => {
    const ttyPassword = "tty-secret-password-103";
    const ptyScript = `
import os, pty, select, subprocess, sys, time

master, slave = pty.openpty()
proc = subprocess.Popen(
    ["node", "scripts/owner-password.mjs", "${OWNER_EMAIL}"],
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
      ...handle.execOptions,
      env,
      timeout: 60_000,
    });
    expect(outputText).toMatch(/输入站长密码：/);
    expect(outputText).toMatch(/站长密码已设置，现有会话已退出。/);
    expect(outputText.includes(ttyPassword)).toBe(false);

    const stored = await db.query<{ password: string }>(
      `SELECT password FROM account WHERE "providerId" = $1`,
      ["credential"],
    );
    expect(stored.rowCount).toBe(1);
    expect(await verifyPassword({ hash: stored.rows[0].password, password: ttyPassword })).toBe(
      true,
    );
    expect(
      await verifyPassword({ hash: stored.rows[0].password, password: "second-password-103" }),
    ).toBe(false);
  });
});
