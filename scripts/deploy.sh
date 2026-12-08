#!/usr/bin/env bash
# 构建当前版本，迁移并初始化站点设置成功后再更新应用。
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/production-compose.sh
production_compose --profile migration build app migrate
production_compose up -d --wait postgres
production_compose --profile migration run --rm --no-deps migrate
production_compose up -d --no-deps --wait app
production_compose up -d --no-deps --force-recreate --wait caddy
production_compose ps
