import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { hashPassword } from "better-auth/crypto";
import pg from "pg";

function readPasswordFromTty() {
  process.stderr.write("输入站长密码：");
  execFileSync("stty", ["-echo"], { stdio: [process.stdin, "ignore", "inherit"] });
  const restoreEcho = () => {
    try {
      execFileSync("stty", ["echo"], { stdio: [process.stdin, "ignore", "inherit"] });
    } catch {}
  };
  const onSigint = () => {
    restoreEcho();
    process.stderr.write("\n");
    process.exit(130);
  };
  process.once("SIGINT", onSigint);
  const input = createInterface({ input: process.stdin, terminal: false });
  return new Promise((resolve) => {
    input.once("line", (line) => resolve(line.replace(/\r$/, "")));
    input.once("close", () => resolve(""));
  }).finally(() => {
    process.removeListener("SIGINT", onSigint);
    input.close();
    process.stdin.pause();
    restoreEcho();
    process.stderr.write("\n");
  });
}

const emails = (process.env.ADMIN_EMAILS ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
const email = (process.argv[2] ?? (emails.length === 1 ? emails[0] : "")).trim().toLowerCase();
if (!process.env.DATABASE_URL || !email || !emails.includes(email)) {
  throw new Error("请设置 DATABASE_URL 和 ADMIN_EMAILS，并指定白名单内的站长邮箱。");
}
const password = process.stdin.isTTY
  ? await readPasswordFromTty()
  : readFileSync(0, "utf8").replace(/\r?\n$/, "");
if (password.length < 8 || password.length > 128) throw new Error("密码长度须为 8 至 128 个字符。");
const hash = await hashPassword(password);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`owner-password:${email}`]);
  const users = await client.query('SELECT id FROM "user" WHERE lower(email) = $1', [email]);
  if (users.rowCount > 1) throw new Error("存在多个大小写不同的同邮箱账号，请先处理。");
  let userId = users.rows[0]?.id;
  if (!userId) {
    userId = randomUUID();
    await client.query('INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $2, $3, true, NOW(), NOW())', [userId, email, email]);
  } else {
    await client.query('UPDATE "user" SET email = $2, "emailVerified" = true, "updatedAt" = NOW() WHERE id = $1', [userId, email]);
  }
  await client.query('DELETE FROM account WHERE "userId" = $1 AND "providerId" = $2', [userId, "credential"]);
  await client.query('INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") VALUES ($1, $2, $3, $2, $4, NOW(), NOW())', [randomUUID(), userId, "credential", hash]);
  await client.query('DELETE FROM session WHERE "userId" = $1', [userId]);
  await client.query("COMMIT");
  console.log("站长密码已设置，现有会话已退出。");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
