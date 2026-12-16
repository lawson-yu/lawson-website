# 生产运维入口使用同一个 Compose 项目和同一份数据库配置。
production_compose() (
  unset DATABASE_URL POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB
  docker compose -f compose.prod.yaml --env-file .env.production -p lawson-website "$@"
)

# 在子进程中导出 COS 备份桶凭据并通过无值 -e 透传给 migrate 容器，
# 避免在命令行参数中明文暴露密钥，同时规避 env-file 对 # / $ / 引号的截断与转义问题。
run_cos_backup_cli() (
  set -euo pipefail
  local cos_bucket=${COS_BACKUP_BUCKET:-}
  local cos_region=${COS_BACKUP_REGION:-na-siliconvalley}
  local cos_prefix=${COS_BACKUP_PREFIX:-lawson-website/postgres}
  local cos_secret_id=${COS_BACKUP_SECRET_ID:-}
  local cos_secret_key=${COS_BACKUP_SECRET_KEY:-}

  if [[ -z "$cos_bucket" ]]; then
    echo "缺少 COS_BACKUP_BUCKET，无法访问 COS 备份桶" >&2
    exit 1
  fi
  if [[ -z "$cos_secret_id" || -z "$cos_secret_key" ]]; then
    echo "已配置 COS_BACKUP_BUCKET，但缺少 COS_BACKUP_SECRET_ID 或 COS_BACKUP_SECRET_KEY" >&2
    exit 1
  fi

  local volume_mount=$1
  local cos_subcommand=$2
  shift 2

  local -a cos_args=()
  while (($# > 0)); do
    if [[ "$1" == "--" ]]; then
      shift
      break
    fi
    cos_args+=("$1")
    shift
  done

  local -a volume_args=()
  if [[ -n "$volume_mount" ]]; then
    volume_args=(-v "$volume_mount")
  fi

  export COS_BACKUP_BUCKET="$cos_bucket"
  export COS_BACKUP_REGION="$cos_region"
  export COS_BACKUP_PREFIX="$cos_prefix"
  export COS_BACKUP_SECRET_ID="$cos_secret_id"
  export COS_BACKUP_SECRET_KEY="$cos_secret_key"

  "$@" --profile migration run --rm --no-deps -T \
    -e COS_BACKUP_BUCKET \
    -e COS_BACKUP_REGION \
    -e COS_BACKUP_PREFIX \
    -e COS_BACKUP_SECRET_ID \
    -e COS_BACKUP_SECRET_KEY \
    "${volume_args[@]+"${volume_args[@]}"}" \
    --entrypoint node \
    migrate scripts/cos-backup.mjs "$cos_subcommand" "${cos_args[@]+"${cos_args[@]}"}"
)
