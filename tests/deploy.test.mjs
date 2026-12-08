import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("更新已有部署后 Caddy 使用新的代理配置", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "lawson-deploy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const activeConfig = join(directory, "active-config");
  writeFileSync(activeConfig, "旧配置");
  const docker = join(directory, "docker");
  writeFileSync(docker, `#!/usr/bin/env bash
set -eu
if [[ " $* " == *" up "* && " $* " == *" caddy "* && " $* " == *" --force-recreate "* ]]; then
  cp "$TEST_NEW_CONFIG" "$TEST_ACTIVE_CONFIG"
fi
`);
  chmodSync(docker, 0o755);
  const result = spawnSync("bash", [join(root, "scripts/deploy.sh")], {
    cwd: root,
    env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, TEST_NEW_CONFIG: join(root, "caddy/Caddyfile"), TEST_ACTIVE_CONFIG: activeConfig },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(activeConfig, "utf8"), readFileSync(join(root, "caddy/Caddyfile"), "utf8"));
});
