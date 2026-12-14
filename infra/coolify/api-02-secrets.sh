#!/usr/bin/env bash
# API-02 · Secrets xác thực cho pm-api: JWT_SECRET, AUTH_ENCRYPTION_KEY.
#  - Production: sinh ngẫu nhiên nếu CHƯA có. Không bao giờ ghi đè
#    (đổi AUTH_ENCRYPTION_KEY = mất khoá TOTP đã mã hoá → phải chạy lại pm-setup).
#  - Preview: bộ giá trị RIÊNG (sinh mới nếu thiếu hoặc trùng production) + DOCS_ENABLED=true.
# Giá trị secret không bao giờ được in ra; chỉ báo tên biến và trạng thái.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./api-02-secrets.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./api-02-secrets.sh apply
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
command -v openssl >/dev/null || { echo "Cần openssl" >&2; exit 2; }
API="${COOLIFY_URL%/}/api/v1"
APP_NAME="pm-api"

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
# Body đi qua stdin (không nằm trong tham số dòng lệnh, không hiện trong `ps`).
api() {
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    printf '%s' "$body" | curl -sS --fail-with-body -X "$m" "${AUTH[@]}" \
      -H 'Content-Type: application/json' --data-binary @- "$API$p"
  else
    curl -sS --fail-with-body -X "$m" "${AUTH[@]}" "$API$p"
  fi
}
say() { printf '%-9s %s\n' "$1" "$2"; }

gen() {
  case "$1" in
    JWT_SECRET) openssl rand -hex 32 ;;               # 64 ký tự
    AUTH_ENCRYPTION_KEY) openssl rand -base64 32 ;;   # đúng 32 byte
    *) echo "biến lạ $1" >&2; return 1 ;;
  esac
}
# value <envs-json> <key> <preview:true|false>
value() { jq -r --arg k "$2" --argjson p "$3" '[.[]|select(.key==$k and ((.is_preview // false)==$p))][0].value // empty' <<<"$1"; }

# put <key> <value> <preview> <đã-có:0|1>: POST nếu chưa có, PATCH nếu có.
put() {
  local body
  body=$(jq -nc --arg k "$1" --arg v "$2" --argjson p "$3" '{key:$k,value:$v,is_preview:$p,is_literal:true}')
  if [[ "$4" == 0 ]]; then api POST "/applications/$APP_UUID/envs" "$body" >/dev/null
  else api PATCH "/applications/$APP_UUID/envs" "$body" >/dev/null; fi
}
has() { jq -r --arg k "$2" --argjson p "$3" '[.[]|select(.key==$k and ((.is_preview // false)==$p))]|length' <<<"$1"; }

echo "== API-02 · chế độ: $MODE"
APP_UUID=$(api GET /applications | jq -r --arg n "$APP_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$APP_UUID" ]] || { say "LỖI" "chưa có app $APP_NAME"; exit 1; }

for KEY in JWT_SECRET AUTH_ENCRYPTION_KEY; do
  # 1. Production: chỉ tạo khi thiếu.
  ENVS=$(api GET "/applications/$APP_UUID/envs")
  if [[ -n "$(value "$ENVS" "$KEY" false)" ]]; then
    say "CÓ" "$KEY (production) — giữ nguyên"
  elif [[ "$MODE" == apply ]]; then
    put "$KEY" "$(gen "$KEY")" false "$(has "$ENVS" "$KEY" false)"
    say "TẠO" "$KEY (production, ngẫu nhiên)"
  else
    say "SẼ TẠO" "$KEY (production, ngẫu nhiên)"
  fi

  # 2. Preview: phải có và KHÁC production (Coolify tự chép bản production sang preview khi thêm biến).
  ENVS=$(api GET "/applications/$APP_UUID/envs")
  PROD=$(value "$ENVS" "$KEY" false)
  PREV=$(value "$ENVS" "$KEY" true)
  if [[ -n "$PREV" && "$PREV" != "$PROD" ]]; then
    say "CÓ" "$KEY (preview, giá trị riêng)"
  elif [[ "$MODE" == apply ]]; then
    put "$KEY" "$(gen "$KEY")" true "$(has "$ENVS" "$KEY" true)"
    say "ĐẶT" "$KEY (preview, giá trị riêng)"
  else
    say "SẼ ĐẶT" "$KEY (preview, giá trị riêng)"
  fi
done

# 3. DOCS_ENABLED=true chỉ ở preview (production mặc định tắt /docs).
ENVS=$(api GET "/applications/$APP_UUID/envs")
if [[ "$(value "$ENVS" DOCS_ENABLED true)" == true ]]; then
  say "CÓ" "DOCS_ENABLED=true (preview)"
elif [[ "$MODE" == apply ]]; then
  put DOCS_ENABLED true true "$(has "$ENVS" DOCS_ENABLED true)"
  say "ĐẶT" "DOCS_ENABLED=true (preview)"
else
  say "SẼ ĐẶT" "DOCS_ENABLED=true (preview)"
fi
# Coolify có thể chép DOCS_ENABLED sang production; production phải không có hoặc =false.
ENVS=$(api GET "/applications/$APP_UUID/envs")
PD=$(value "$ENVS" DOCS_ENABLED false)
if [[ -z "$PD" || "$PD" == false ]]; then
  say "CÓ" "production không bật DOCS_ENABLED"
elif [[ "$MODE" == apply ]]; then
  put DOCS_ENABLED false false 1
  say "ĐẶT" "DOCS_ENABLED=false (production)"
else
  say "SẼ ĐẶT" "DOCS_ENABLED=false (production)"
fi

echo "== Xong ($MODE). Có hiệu lực ở lần deploy $APP_NAME kế tiếp."
