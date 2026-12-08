#!/usr/bin/env bash
set -euo pipefail

pnpm check
pnpm test
pnpm test tests/integration
pnpm test:e2e
pnpm build
TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts
