import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), "utf8");

test("生产 Compose 构建将同一 Server Actions 密钥安全传给 Next builder", () => {
  const dockerfile = read("Dockerfile");
  const compose = read("compose.prod.yaml");
  const envExample = read(".env.production.example");
  const composeEntry = read("scripts/production-compose.sh");

  assert.match(envExample, /^NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=.*$/m);
  assert.match(compose, /build:\n\s+context: \.\n\s+target: runner\n\s+secrets:\n\s+- next_server_actions_encryption_key/);
  assert.match(compose, /secrets:\n\s+next_server_actions_encryption_key:\n\s+environment: NEXT_SERVER_ACTIONS_ENCRYPTION_KEY/);
  assert.match(dockerfile, /RUN --mount=type=secret,id=next_server_actions_encryption_key,required=true\s+NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="\$\(cat \/run\/secrets\/next_server_actions_encryption_key\)" pnpm build/);
  assert.match(compose, /env_file:\n\s+- \.env\.production/);
  assert.match(composeEntry, /docker compose -f compose\.prod\.yaml --env-file \.env\.production -p lawson-website/);
});

test("开发入口拒绝终端注入的数据库地址且不回显凭据", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "lawson-local-target-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, ".env"), 'DATABASE_URL="postgresql://dev:dev@localhost:5432/dev"\n');
  const env = { ...process.env, DATABASE_URL: "postgresql://user:injected-secret@production.example:5432/prod" };
  for (const operation of ["migrate", "seed-demo", "studio"]) {
    const result = spawnSync(process.execPath, [join(root, "scripts/local-database.mjs"), operation], {
      cwd: directory, env, encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /数据库目标与本地 Compose 不匹配/);
    assert.doesNotMatch(result.stderr, /injected-secret/);
  }
});

test("生产迁移容器先检查目标再迁移和初始化", () => {
  const dockerfile = read("Dockerfile");
  assert.match(dockerfile, /validate-production-database\.mjs && pnpm exec prisma migrate deploy && pnpm exec prisma db execute --file prisma\/initialize-site\.sql/);
  const deploy = read("scripts/deploy.sh");
  assert.match(deploy, /run --rm --no-deps migrate\nproduction_compose up -d --no-deps --wait app/);

  const script = join(root, "scripts/validate-production-database.mjs");
  const check = (DATABASE_URL) => spawnSync(process.execPath, [script], {
    env: { ...process.env, DATABASE_URL, POSTGRES_DB: "lawson_website" }, encoding: "utf8",
  });
  assert.equal(check("postgresql://user:secret@postgres:5432/lawson_website?schema=public").status, 0);
  for (const target of ["localhost/lawson_website", "postgres/other", "postgres/lawson_website?host=elsewhere"]) {
    const result = check(`postgresql://user:injected-secret@${target}`);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /请检查 \.env\.production/);
    assert.doesNotMatch(result.stderr, /injected-secret/);
  }
});

test("环境模板已清理废弃的 Google OAuth 与 SMTP 配置并保留必需变量", () => {
  const prod = read(".env.production.example");
  const dev = read(".env.example");
  for (const content of [prod, dev]) {
    assert.doesNotMatch(content, /Google OAuth|\/api\/auth\/callback\/google/);
    assert.doesNotMatch(content, /^SMTP_(HOST|PORT|USER|PASSWORD|FROM)=/m);
  }
  for (const key of [
    "APP_DOMAIN",
    "DATABASE_URL",
    "BETTER_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "ADMIN_EMAILS",
    "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY",
    "POSTGRES_USER",
    "POSTGRES_PASSWORD",
    "POSTGRES_DB",
    "UMAMI_WEBSITE_ID",
    "SITE_URL",
    "MEDIA_DRIVER",
    "MEDIA_PUBLIC_BASE_URL",
    "COS_SECRET_ID",
    "COS_SECRET_KEY",
    "COS_BUCKET",
    "COS_REGION",
    "COS_MEDIA_PREFIX",
  ]) {
    assert.match(prod, new RegExp(`^${key}=`, "m"));
  }
  for (const key of ["DATABASE_URL", "BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "ADMIN_EMAILS", "MAILPIT_SMTP_PORT", "MAILPIT_UI_PORT", "SITE_URL", "MEDIA_DRIVER"]) {
    assert.match(dev, new RegExp(`^${key}=`, "m"));
  }
});
