#!/usr/bin/env bash
# 清理过期的访客访问记录。
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/production-compose.sh
production_compose exec -T postgres \
  sh -c 'psql -X -v ON_ERROR_STOP=1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  < scripts/cleanup-visitor-records.sql
