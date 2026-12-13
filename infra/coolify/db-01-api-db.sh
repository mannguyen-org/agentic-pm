#!/usr/bin/env bash
# DB-01 · Nối pm-api với Postgres trên Coolify và chạy migration mỗi lần deploy.
#   - DATABASE_URL của pm-api = URL nội bộ của agentic-pm-postgres cho production;
#     preview đặt RỖNG (thiếu thì Coolify đưa giá trị production vào preview lúc chạy).
#   - Migration KHÔNG chạy ở pre-deployment command (Coolify chạy lệnh đó trong container CŨ),
#     mà chạy lúc container mới khởi động (CMD trong apps/api/Dockerfile). Script gỡ pre-deploy nếu còn.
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
# Preview phải có DATABASE_URL RỖNG: thiếu biến preview thì Coolify vẫn đưa biến production vào
# container preview lúc chạy (chỉ chặn lúc build) → preview chạy migrate lên DB production.
# Biến rỗng ghi đè: config API coi "" là không có DB, CMD bỏ qua migrate.
PREVIEW_JSON=$(api GET "/applications/$APP_UUID/envs" | jq -c '[.[]|select(.key=="DATABASE_URL" and .is_preview)]')
PREVIEW_LEN=$(jq -r 'length' <<<"$PREVIEW_JSON")
PREVIEW_VAL_LEN=$(jq -r '[.[]|(.value // "")|length]|max // 0' <<<"$PREVIEW_JSON")
EMPTY=$(jq -nc '{key:"DATABASE_URL",value:"",is_preview:true,is_literal:true}')
if [[ "$PREVIEW_LEN" == 0 ]]; then
  act "TẠO" "DATABASE_URL rỗng cho preview của $APP_NAME (chặn preview dùng DB production)"
  if [[ "$MODE" == apply ]]; then api POST "/applications/$APP_UUID/envs" "$EMPTY" >/dev/null; fi
elif [[ "$PREVIEW_VAL_LEN" != 0 ]]; then
  act "XOÁ GIÁ TRỊ" "DATABASE_URL ở preview của $APP_NAME (đặt rỗng)"
  if [[ "$MODE" == apply ]]; then api PATCH "/applications/$APP_UUID/envs" "$EMPTY" >/dev/null; fi
else
  say "CÓ" "preview của $APP_NAME có DATABASE_URL rỗng"
fi

# 2. Pre-deployment command phải trống (migration chạy trong CMD của image)
CUR=$(api GET "/applications/$APP_UUID" | jq -r '.pre_deployment_command // ""')
if [[ -z "$CUR" ]]; then
  say "CÓ" "pre-deployment command trống (migration chạy khi container khởi động)"
else
  act "GỠ" "pre-deployment command cũ (chạy trong container cũ, không dùng cho migration)"
  if [[ "$MODE" == apply ]]; then
    api PATCH "/applications/$APP_UUID" '{"pre_deployment_command":null}' >/dev/null
  fi
fi

say "TIẾP" "migration chạy khi container $APP_NAME mới khởi động (merge PR DB-01); seed: node dist/db/seed-cli.js"
echo "== Xong ($MODE)."
