#!/usr/bin/env bash
set -euo pipefail

pnpm check
pnpm test
if [ -d tests/integration ] && [ -n "$(find tests/integration -type f \( -name '*.test.ts' -o -name '*.integration.test.ts' \) -print -quit)" ]; then
  pnpm test tests/integration
fi
pnpm test:e2e
pnpm test:legacy
node --test --test-concurrency=1 tests/visitors.http.test.mjs
node tests/public-site.http.runner.mjs
node tests/public-cloud.http.runner.mjs
node --test tests/admin-mobile.http.integration.mjs
node tests/projects-mobile.http.runner.mjs
node --test tests/article-search.http.integration.mjs
pnpm build
TEST_NEXT_COMMAND=start PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm test:e2e tests/e2e/articles.spec.ts
node --test tests/media.http.integration.mjs
