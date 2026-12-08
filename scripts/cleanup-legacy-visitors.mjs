import pg from "pg";

const ids = [...new Set(process.argv.slice(2))];
const emails = (process.env.ADMIN_EMAILS ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
if (!process.env.DATABASE_URL || !emails.length || !ids.length || ids.some((id) => !id.trim())) {
  throw new Error("请设置 DATABASE_URL、ADMIN_EMAILS，并逐个指定已核对的旧访客账号 ID。");
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const users = await client.query('SELECT id, email FROM "user" WHERE id = ANY($1::text[]) FOR UPDATE', [ids]);
  const credentials = await client.query('SELECT DISTINCT "userId" FROM account WHERE "userId" = ANY($1::text[]) AND ("providerId" = $2 OR password IS NOT NULL)', [ids, "credential"]);
  const protectedIds = new Set(credentials.rows.map((row) => row.userId));
  if (users.rows.some((user) => emails.includes(user.email.trim().toLowerCase()) || protectedIds.has(user.id))) {
    throw new Error("所选账号包含站长白名单或密码账号，未删除任何账号。");
  }
  const result = await client.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [ids]);
  await client.query("COMMIT");
  console.log(`已清理 ${result.rowCount} 个账号及关联会话；不存在的 ID 已跳过。`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
