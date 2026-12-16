#!/usr/bin/env bash
# 从本地 PostgreSQL 归档或腾讯云 COS 私有备份桶恢复数据库。
# 恢复前先校验归档完整性；若 app 正在运行则先停止写入，恢复成功后再拉起并等待健康检查。

_write_cos_env_file() {
  local target_file=$1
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

  chmod 600 "$target_file"
  {
    printf 'COS_BACKUP_BUCKET=%s\n' "$cos_bucket"
    printf 'COS_BACKUP_REGION=%s\n' "$cos_region"
    printf 'COS_BACKUP_PREFIX=%s\n' "$cos_prefix"
    printf 'COS_BACKUP_SECRET_ID=%s\n' "$cos_secret_id"
    printf 'COS_BACKUP_SECRET_KEY=%s\n' "$cos_secret_key"
  } >"$target_file"
}

list_cos_backups() (
  set -euo pipefail
  cos_env_file=$(mktemp "${TMPDIR:-/tmp}/.lawson-cos-env-XXXXXX")
  trap 'rm -f "$cos_env_file"' EXIT
  _write_cos_env_file "$cos_env_file"

  "$@" --profile migration run --rm --no-deps -T \
    --env-file "$cos_env_file" \
    --entrypoint node \
    migrate scripts/cos-backup.mjs list
)

download_cos_backup() (
  set -euo pipefail
  local file_name=$1
  shift
  local directory=${BACKUP_DIR:-backups/postgres}
  local safe_name
  safe_name=$(basename "$file_name")
  if [[ -z "$safe_name" || "$safe_name" == "." || "$safe_name" == ".." ]]; then
    echo "备份文件名无效：$file_name" >&2
    exit 1
  fi

  mkdir -p "$directory"
  local abs_dir
  abs_dir=$(cd "$directory" && pwd)

  cos_env_file=$(mktemp "${TMPDIR:-/tmp}/.lawson-cos-env-XXXXXX")
  trap 'rm -f "$cos_env_file"' EXIT
  _write_cos_env_file "$cos_env_file"

  "$@" --profile migration run --rm --no-deps -T \
    --env-file "$cos_env_file" \
    -v "$abs_dir:/backups" \
    --entrypoint node \
    migrate scripts/cos-backup.mjs download "$safe_name" "/backups/$safe_name" >&2

  printf '%s\n' "$directory/$safe_name"
)

restore_postgres() (
  set -euo pipefail
  local backup_file=$1
  shift

  if [[ ! -f "$backup_file" || ! -s "$backup_file" ]]; then
    echo "备份文件不存在或为空：$backup_file" >&2
    exit 1
  fi

  # 先校验归档目录可读，避免损坏归档触发停服或破坏现有数据。
  "$@" exec -T postgres pg_restore --list <"$backup_file" >/dev/null

  local app_was_running=0
  if [[ -n "$("$@" ps -q --status running app 2>/dev/null || true)" ]]; then
    app_was_running=1
    echo "停止 app 容器以防止恢复期间写入..."
    "$@" stop app
  fi

  echo "开始从 $backup_file 恢复 PostgreSQL..."
  if ! "$@" exec -T postgres \
    sh -c 'pg_restore --exit-on-error --clean --if-exists --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
    <"$backup_file"; then
    if ((app_was_running)); then
      echo "数据库恢复失败，app 容器已保持停止状态，请排查后再手动启动" >&2
    fi
    exit 1
  fi

  if ((app_was_running)); then
    echo "重启 app 容器并等待健康检查通过..."
    "$@" up -d --no-deps --wait app
  fi

  echo "已完成数据库恢复：$backup_file"
)

_usage() {
  cat <<'EOF' >&2
用法：
  ./scripts/restore-postgres.sh <本地备份文件路径>
  ./scripts/restore-postgres.sh --from-cos <云端备份文件名>
  ./scripts/restore-postgres.sh --list-cos
EOF
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  cd "$(dirname "$0")/.."
  source scripts/production-compose.sh
  if [[ -f .env.backup ]]; then
    set -a
    source .env.backup
    set +a
  fi

  case "${1:-}" in
    --list-cos)
      list_cos_backups production_compose
      ;;
    --from-cos)
      if [[ -z "${2:-}" ]]; then
        _usage
        exit 1
      fi
      downloaded=$(download_cos_backup "$2" production_compose)
      restore_postgres "$downloaded" production_compose
      ;;
    ""|-h|--help)
      _usage
      exit 1
      ;;
    *)
      restore_postgres "$1" production_compose
      ;;
  esac
fi
