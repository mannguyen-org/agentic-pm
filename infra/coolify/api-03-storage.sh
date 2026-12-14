#!/usr/bin/env bash
# API-03 · Kho file cho pm-api (lựa chọn 1a): presigned URL qua domain public của Garage.
#  1. pm-api (production): chép S3_* từ shared vars của project (INF-04) + S3_PUBLIC_ENDPOINT=https://s3-pm.<domain>
#  2. pm-api (preview): mọi S3_* RỖNG (preview không được chạm bucket production)
#  3. Garage: gán domain https://s3-pm.<domain> → cổng 3900 (S3 API), khởi động lại service
# CORS của bucket do API tự đặt lúc khởi động (theo CORS_ORIGINS), không cần làm ở đây.
# Không in giá trị secret; chỉ báo tên biến và trạng thái.
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./api-03-storage.sh plan   # mặc định
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./api-03-storage.sh apply
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
: "${ROOT_DOMAIN:?Cần ROOT_DOMAIN}"
API="${COOLIFY_URL%/}/api/v1"
PROJECT_NAME="${PROJECT_NAME:-agentic-pm}"
APP_NAME="pm-api"
GARAGE_NAME="${GARAGE_NAME:-agentic-pm-garage}"
PUBLIC_URL="https://s3-pm.${ROOT_DOMAIN}"
COPY_KEYS=(S3_ENDPOINT S3_BUCKET S3_REGION S3_FORCE_PATH_STYLE S3_ACCESS_KEY S3_SECRET_KEY)
ALL_KEYS=("${COPY_KEYS[@]}" S3_PUBLIC_ENDPOINT)

AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
# Body qua stdin: không nằm trong tham số dòng lệnh.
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
# val <json> <key> <preview:true|false> ; cnt: số bản ghi
val() { jq -r --arg k "$2" --argjson p "$3" '[.[]|select(.key==$k and ((.is_preview // false)==$p))][0].value // empty' <<<"$1"; }
cnt() { jq -r --arg k "$2" --argjson p "$3" '[.[]|select(.key==$k and ((.is_preview // false)==$p))]|length' <<<"$1"; }
put() { # put <key> <value> <preview> <đã-có>
  local body
  body=$(jq -nc --arg k "$1" --arg v "$2" --argjson p "$3" '{key:$k,value:$v,is_preview:$p,is_literal:true}')
  if [[ "$4" == 0 ]]; then api POST "/applications/$APP_UUID/envs" "$body" >/dev/null
  else api PATCH "/applications/$APP_UUID/envs" "$body" >/dev/null; fi
}

echo "== API-03 · chế độ: $MODE"
PROJECT_UUID=$(api GET /projects | jq -r --arg n "$PROJECT_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
APP_UUID=$(api GET /applications | jq -r --arg n "$APP_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
GARAGE_UUID=$(api GET /services | jq -r --arg n "$GARAGE_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$PROJECT_UUID" && -n "$APP_UUID" && -n "$GARAGE_UUID" ]] || { say "LỖI" "thiếu project/app/Garage"; exit 1; }
SHARED=$(api GET "/projects/$PROJECT_UUID/envs")

# 1 + 2. Biến môi trường của pm-api
want_prod() { # giá trị production mong muốn
  if [[ "$1" == S3_PUBLIC_ENDPOINT ]]; then echo "$PUBLIC_URL"; else jq -r --arg k "$1" '[.[]|select(.key==$k)][0].value // empty' <<<"$SHARED"; fi
}
for KEY in "${ALL_KEYS[@]}"; do
  WANT=$(want_prod "$KEY")
  [[ -n "$WANT" ]] || { say "LỖI" "shared var $KEY của project rỗng (chạy INF-04)"; exit 1; }
  for PREVIEW in false true; do
    ENVS=$(api GET "/applications/$APP_UUID/envs")
    CUR=$(val "$ENVS" "$KEY" "$PREVIEW"); N=$(cnt "$ENVS" "$KEY" "$PREVIEW")
    if [[ "$PREVIEW" == false ]]; then TARGET="$WANT"; LABEL="production"; else TARGET=""; LABEL="preview, rỗng"; fi
    SHOW="$KEY ($LABEL)"; [[ "$KEY" == S3_PUBLIC_ENDPOINT && "$PREVIEW" == false ]] && SHOW="$KEY=$PUBLIC_URL (production)"
    if [[ "$N" != 0 && "$CUR" == "$TARGET" ]]; then
      say "CÓ" "$SHOW"
    elif [[ "$MODE" == apply ]]; then
      put "$KEY" "$TARGET" "$PREVIEW" "$N"; say "ĐẶT" "$SHOW"
    else
      say "SẼ ĐẶT" "$SHOW"
    fi
  done
done

# 3. Domain public cho Garage (S3 API cổng 3900)
CUR_FQDN=$(api GET "/services/$GARAGE_UUID" | jq -r '[.applications[]|select(.name=="garage")][0].fqdn // empty')
WANT_FQDN="$PUBLIC_URL:3900"
if [[ "$CUR_FQDN" == "$WANT_FQDN" || "$CUR_FQDN" == "$PUBLIC_URL" ]]; then
  say "CÓ" "Garage domain $PUBLIC_URL → :3900"
elif [[ "$MODE" == apply ]]; then
  api PATCH "/services/$GARAGE_UUID" "$(jq -nc --arg u "$WANT_FQDN" '{urls:[{name:"garage",url:$u}]}')" >/dev/null
  api POST "/services/$GARAGE_UUID/restart" >/dev/null
  say "ĐẶT" "Garage domain $PUBLIC_URL → :3900, khởi động lại service (gián đoạn vài giây)"
else
  say "SẼ ĐẶT" "Garage domain $PUBLIC_URL → :3900 (hiện: ${CUR_FQDN:-chưa có}), khởi động lại service"
fi

echo "== Xong ($MODE). Biến pm-api có hiệu lực ở lần deploy kế tiếp."
