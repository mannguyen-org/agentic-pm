#!/usr/bin/env bash
# DB-01 · Nối pm-api với Postgres trên Coolify và chạy migration mỗi lần deploy.
#   - DATABASE_URL của pm-api = URL nội bộ của agentic-pm-postgres (chỉ môi trường production,
#     KHÔNG đặt cho preview: preview không được chạy migration lên DB production).
#   - Pre-deployment command: prisma migrate deploy, bỏ qua khi không có DATABASE_URL (preview).
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./db-01-api-db.sh plan    # mặc định, chỉ GET
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./db-01-api-db.sh apply
#
# Idempotent. Không in giá trị DATABASE_URL.
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
API="${COOLIFY_URL%/}/api/v1"
APP_NAME="pm-api"
DB_NAME="agentic-pm-postgres"
# shellcheck disable=SC2016  # $DATABASE_URL được shell trong container mở rộng, không phải ở đây
PRE_DEPLOY='sh -c '\''[ -z "$DATABASE_URL" ] || node_modules/.bin/prisma migrate deploy'\'''

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
api() {
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$body" "$API$p"
  else
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" "$API$p"
  fi
}
say() { printf '%-8s %s\n' "$1" "$2"; }
act() { if [[ "$MODE" == apply ]]; then say "$1" "$2"; else say "SẼ $1" "$2"; fi; }

echo "== DB-01 · chế độ: $MODE"

APP_UUID=$(api GET /applications | jq -r --arg n "$APP_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
DB_UUID=$(api GET /databases | jq -r --arg n "$DB_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$APP_UUID" ]] || { say "LỖI" "chưa có app $APP_NAME (chạy GH-01 trước)"; exit 1; }
[[ -n "$DB_UUID" ]] || { say "LỖI" "chưa có database $DB_NAME (chạy INF-04 trước)"; exit 1; }
say "CÓ" "app $APP_NAME, database $DB_NAME"

DB_URL=$(api GET "/databases/$DB_UUID" | jq -r '.internal_db_url // empty')
[[ -n "$DB_URL" ]] || { say "LỖI" "không đọc được URL nội bộ của $DB_NAME"; exit 1; }

# 1. DATABASE_URL (production, không preview)
ENVS=$(api GET "/applications/$APP_UUID/envs")
HAS_PROD=$(jq -r '[.[]|select(.key=="DATABASE_URL" and (.is_preview|not))]|length' <<<"$ENVS")
HAS_PREVIEW=$(jq -r '[.[]|select(.key=="DATABASE_URL" and .is_preview)]|length' <<<"$ENVS")
BODY=$(jq -nc --arg v "$DB_URL" '{key:"DATABASE_URL",value:$v,is_preview:false,is_literal:true}')
if [[ "$HAS_PROD" == 0 ]]; then
  act "TẠO" "biến DATABASE_URL cho $APP_NAME (production) = URL nội bộ $DB_NAME"
  if [[ "$MODE" == apply ]]; then api POST "/applications/$APP_UUID/envs" "$BODY" >/dev/null; fi
else
  act "CẬP NHẬT" "biến DATABASE_URL cho $APP_NAME (production)"
  if [[ "$MODE" == apply ]]; then api PATCH "/applications/$APP_UUID/envs" "$BODY" >/dev/null; fi
fi
# Coolify tự tạo bản sao cho preview khi thêm biến → xoá, preview không được chạm DB production.
PREVIEW_UUIDS=$(api GET "/applications/$APP_UUID/envs" | jq -r '.[]|select(.key=="DATABASE_URL" and .is_preview)|.uuid')
if [[ -n "$PREVIEW_UUIDS" || "$HAS_PREVIEW" != 0 ]]; then
  act "XOÁ" "DATABASE_URL ở preview của $APP_NAME"
  if [[ "$MODE" == apply ]]; then
    for u in $PREVIEW_UUIDS; do api DELETE "/applications/$APP_UUID/envs/$u" >/dev/null; done
  fi
else
  say "CÓ" "preview của $APP_NAME không có DATABASE_URL"
fi

# 2. Pre-deployment command
CUR=$(api GET "/applications/$APP_UUID" | jq -r '.pre_deployment_command // ""')
if [[ "$CUR" == "$PRE_DEPLOY" ]]; then
  say "CÓ" "pre-deployment command: prisma migrate deploy"
else
  act "ĐẶT" "pre-deployment command: prisma migrate deploy (bỏ qua nếu không có DATABASE_URL)"
  if [[ "$MODE" == apply ]]; then
    api PATCH "/applications/$APP_UUID" "$(jq -nc --arg c "$PRE_DEPLOY" '{pre_deployment_command:$c}')" >/dev/null
  fi
fi

say "TIẾP" "migration chạy ở lần deploy $APP_NAME kế tiếp (merge PR DB-01); seed: node dist/db/seed-cli.js"
echo "== Xong ($MODE)."
