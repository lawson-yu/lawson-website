#!/usr/bin/env bash
set -euo pipefail

pnpm test
node --test --test-concurrency=1 tests/visitors.http.test.mjs tests/rss.http.test.mjs
node --test tests/owner-password.http.test.mjs
node tests/public-site.http.runner.mjs
node tests/public-cloud.http.runner.mjs
SKIP_ARTICLES_HTTP=1 node --test tests/database.integration.mjs tests/visitors.integration.mjs
node --test tests/article-search.http.integration.mjs
node --test tests/seo.http.integration.mjs
pnpm build
TEST_NEXT_COMMAND=start node tests/articles.http.runner.mjs
node --test tests/media.http.integration.mjs
