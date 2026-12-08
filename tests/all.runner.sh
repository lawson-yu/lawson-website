#!/usr/bin/env bash
set -euo pipefail

pnpm check
pnpm test
pnpm test tests/integration
pnpm test:e2e
pnpm build
