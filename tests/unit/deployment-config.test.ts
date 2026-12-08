import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("数据库目标防误操作脚本校验", () => {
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

  test("生产数据库目标校验拒绝非生产目标且不回显凭据", () => {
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
