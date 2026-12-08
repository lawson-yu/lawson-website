import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("部署与基础设施配置校验", () => {
  test("生产 Compose 构建将同一 Server Actions 密钥安全传给 Next builder", () => {
    const dockerfile = read("Dockerfile");
    const compose = read("compose.prod.yaml");
    const envExample = read(".env.production.example");
    const composeEntry = read("scripts/production-compose.sh");

    expect(envExample).toMatch(/^NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=.*$/m);
    expect(compose).toMatch(
      /build:\n\s+context: \.\n\s+target: runner\n\s+secrets:\n\s+- next_server_actions_encryption_key/,
    );
    expect(compose).toMatch(
      /secrets:\n\s+next_server_actions_encryption_key:\n\s+environment: NEXT_SERVER_ACTIONS_ENCRYPTION_KEY/,
    );
    expect(dockerfile).toMatch(
      /RUN --mount=type=secret,id=next_server_actions_encryption_key,required=true\s+NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="\$\(cat \/run\/secrets\/next_server_actions_encryption_key\)" pnpm build/,
    );
    expect(compose).toMatch(/env_file:\n\s+- \.env\.production/);
    expect(composeEntry).toMatch(/docker compose -f compose\.prod\.yaml --env-file \.env\.production -p lawson-website/);
  });

  test("开发入口拒绝终端注入的数据库地址且不回显凭据", () => {
    const directory = mkdtempSync(join(tmpdir(), "lawson-local-target-"));
    try {
      writeFileSync(join(directory, ".env"), 'DATABASE_URL="postgresql://dev:dev@localhost:5432/dev"\n');
      const env = { ...process.env, DATABASE_URL: "postgresql://user:injected-secret@production.example:5432/prod" };
      for (const operation of ["migrate", "seed-demo", "studio"]) {
        const result = spawnSync(process.execPath, [join(root, "scripts/local-database.mjs"), operation], {
          cwd: directory,
          env,
          encoding: "utf8",
        });
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/数据库目标与本地 Compose 不匹配/);
        expect(result.stderr).not.toMatch(/injected-secret/);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("生产迁移容器先检查目标再迁移和初始化", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toMatch(
      /validate-production-database\.mjs && pnpm exec prisma migrate deploy && pnpm exec prisma db execute --file prisma\/initialize-site\.sql/,
    );
    const deploy = read("scripts/deploy.sh");
    expect(deploy).toMatch(/run --rm --no-deps migrate\nproduction_compose up -d --no-deps --wait app/);

    const script = join(root, "scripts/validate-production-database.mjs");
    const check = (DATABASE_URL: string) =>
      spawnSync(process.execPath, [script], {
        env: { ...process.env, DATABASE_URL, POSTGRES_DB: "lawson_website" },
        encoding: "utf8",
      });
    expect(check("postgresql://user:secret@postgres:5432/lawson_website?schema=public").status).toBe(0);
    for (const target of ["localhost/lawson_website", "postgres/other", "postgres/lawson_website?host=elsewhere"]) {
      const result = check(`postgresql://user:injected-secret@${target}`);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/请检查 \.env\.production/);
      expect(result.stderr).not.toMatch(/injected-secret/);
    }
  });
});
