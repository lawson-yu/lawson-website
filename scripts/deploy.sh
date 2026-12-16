#!/usr/bin/env bash
# 构建当前版本，迁移并初始化站点设置成功后再更新应用。
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/production-compose.sh
production_compose --profile migration build app migrate

if [[ "${SKIP_PRE_DEPLOY_BACKUP:-0}" == "1" ]]; then
  echo "已设置 SKIP_PRE_DEPLOY_BACKUP=1，跳过发版前自动备份"
elif [[ -n "$(production_compose ps -q --status running postgres 2>/dev/null || true)" ]]; then
  if ! production_compose exec -T postgres sh -c 'pg_isready -U "$POSTGRES_USER" -d "${POSTGRES_DB:-lawson_website}"' >/dev/null 2>&1; then
    echo "检测到运行中的 postgres 容器，但数据库不可连通，已中止发布" >&2
    exit 1
  fi
  echo "检测到运行中的 postgres 容器，开始执行发版前自动备份..."
  ./scripts/backup-postgres.sh
else
  echo "未检测到运行中的 postgres 容器（首次部署），跳过发版前自动备份"
fi

production_compose up -d --wait postgres
production_compose --profile migration run --rm --no-deps migrate
production_compose up -d --no-deps --wait app
caddy_was_running=$(production_compose ps -q --status running caddy 2>/dev/null || true)
production_compose up -d --no-deps --wait caddy
if [[ -n "$caddy_was_running" && "$caddy_was_running" == "$(production_compose ps -q --status running caddy 2>/dev/null || true)" ]]; then
  production_compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
fi
production_compose ps

# 自动清理无用悬空镜像与 7 天前的构建缓存，防止单机长期发布撑爆磁盘。
echo "清理无用 Docker 镜像与过期构建缓存..."
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --filter "until=168h" >/dev/null 2>&1 || true
