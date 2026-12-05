#!/usr/bin/env bash
set -euo pipefail

pnpm test:fast
pnpm test:http:non-public
pnpm test:public-site
pnpm test:public-cloud
SKIP_ARTICLES_HTTP=1 pnpm test:integration
pnpm test:article-search
pnpm build
TEST_NEXT_COMMAND=start pnpm test:articles-http
pnpm test:media
