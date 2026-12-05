# 生产运维入口使用同一个 Compose 项目和同一份数据库配置。
production_compose() (
  unset DATABASE_URL POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB
  docker compose -f compose.prod.yaml --env-file .env.production -p lawson-website "$@"
)
