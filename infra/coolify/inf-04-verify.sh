#!/usr/bin/env bash
# INF-04 · Kiểm tra qua Coolify API: 3 resource healthy, shared vars đủ, backup gần nhất thành công.
# Dùng: COOLIFY_URL=https://<coolify-domain> [COOLIFY_TOKEN=...] ./inf-04-verify.sh
# Không in giá trị biến. Kiểm tra kết nối từ container: xem docs/runbook/INF-04-coolify-project.md mục 6.
set -uo pipefail
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
API="${COOLIFY_URL%/}/api/v1"
AUTH=()
[[ -n "${COOLIFY_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer ${COOLIFY_TOKEN}")
api() { curl -sS --fail-with-body "${AUTH[@]}" "$API$1"; }
FAIL=0
ok()  { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; FAIL=1; }

PROJECT_UUID=$(api /projects | jq -r '.[]|select(.name=="agentic-pm")|.uuid' | head -1)
[[ -n "$PROJECT_UUID" ]] && ok "project agentic-pm" || { bad "project agentic-pm"; exit 1; }

for n in agentic-pm-postgres agentic-pm-redis; do
  st=$(api /databases | jq -r --arg n "$n" '.[]|select(.name==$n)|.status' | head -1)
  [[ "$st" == running:healthy ]] && ok "$n $st" || bad "$n ${st:-không có}"
done
st=$(api /services | jq -r '.[]|select(.name=="agentic-pm-garage")|.status' | head -1)
[[ "$st" == running:healthy ]] && ok "agentic-pm-garage $st" || bad "agentic-pm-garage ${st:-không có}"
net=$(api /services | jq -r '.[]|select(.name=="agentic-pm-garage")|.connect_to_docker_network' | head -1)
[[ "$net" == true ]] && ok "agentic-pm-garage nối mạng coolify" || bad "agentic-pm-garage chưa nối mạng coolify (app/runner không gọi được)"

keys=$( { api "/projects/$PROJECT_UUID/envs"; api "/projects/$PROJECT_UUID/environments/production/envs"; } | jq -r '.[].key')   # cấp project + environment
for k in DATABASE_URL REDIS_URL S3_ENDPOINT S3_BUCKET S3_REGION S3_FORCE_PATH_STYLE S3_ACCESS_KEY S3_SECRET_KEY ANTHROPIC_API_KEY; do
  grep -qx "$k" <<<"$keys" && ok "shared var $k" || bad "shared var $k chưa có"
done

PG_UUID=$(api /databases | jq -r '.[]|select(.name=="agentic-pm-postgres")|.uuid' | head -1)
if [[ -n "$PG_UUID" ]]; then
  B=$(api "/databases/$PG_UUID/backups" | jq -r '.[0].uuid // empty')
  if [[ -z "$B" ]]; then bad "chưa có lịch backup"; else
    ok "lịch backup: $(api "/databases/$PG_UUID/backups" | jq -r '.[0].frequency')"
    last=$(api "/databases/$PG_UUID/backups/$B/executions" | jq -r '(.executions // .)[0] | "\(.status) size=\(.size)B \(.created_at) (xác nhận file trên R2 bằng tay: API không báo trạng thái upload)"' 2>/dev/null)
    [[ "$last" == success* ]] && ok "backup gần nhất: $last" || bad "backup gần nhất: ${last:-chưa chạy}"
  fi
fi
exit $FAIL
