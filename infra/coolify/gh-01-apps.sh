#!/usr/bin/env bash
# GH-01 · Tạo app pm-api và pm-console trên Coolify từ repo qua GitHub App của Coolify,
# auto-deploy khi push main, Preview Deployments với URL một cấp (ADR-003).
#
# Dùng:
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./gh-01-apps.sh plan    # mặc định, chỉ GET
#   COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> [COOLIFY_TOKEN=...] ./gh-01-apps.sh apply
#
# Idempotent theo tên app. Không chứa domain/IP: repo là public.
set -euo pipefail

MODE="${1:-plan}"
[[ "$MODE" == plan || "$MODE" == apply ]] || { echo "Dùng: $0 [plan|apply]" >&2; exit 2; }
: "${COOLIFY_URL:?Cần COOLIFY_URL}"
: "${ROOT_DOMAIN:?Cần ROOT_DOMAIN (domain gốc, ví dụ example.com)}"
API="${COOLIFY_URL%/}/api/v1"

PROJECT_NAME="agentic-pm"
ENV_NAME="production"
SERVER_NAME="localhost"
REPO="${REPO:-mannguyen-org/agentic-pm}"
BRANCH="${BRANCH:-main}"
GITHUB_APP_NAME="${GITHUB_APP_NAME:-}"   # để trống: lấy GitHub App (không public) duy nhất trên Coolify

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
say()  { printf '%-8s %s\n' "$1" "$2"; }
will() { if [[ "$MODE" == apply ]]; then say "TẠO" "$1"; else say "SẼ TẠO" "$1"; fi; }

echo "== GH-01 · chế độ: $MODE"

SERVER_UUID=$(api GET /servers | jq -r --arg n "$SERVER_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
PROJECT_UUID=$(api GET /projects | jq -r --arg n "$PROJECT_NAME" '.[]|select(.name==$n)|.uuid' | head -1)
[[ -n "$SERVER_UUID" && -n "$PROJECT_UUID" ]] || { say "LỖI" "thiếu server '$SERVER_NAME' hoặc project '$PROJECT_NAME' (chạy INF-04 trước)"; exit 1; }
say "CÓ" "server $SERVER_NAME, project $PROJECT_NAME"

APPS_JSON=$(api GET /github-apps)
if [[ -n "$GITHUB_APP_NAME" ]]; then
  GH_APP_UUID=$(jq -r --arg n "$GITHUB_APP_NAME" '.[]|select(.name==$n)|.uuid' <<<"$APPS_JSON" | head -1)
else
  mapfile -t PRIV < <(jq -r '.[]|select(.is_public|not)|.uuid' <<<"$APPS_JSON")
  if (( ${#PRIV[@]} > 1 )); then say "LỖI" "có ${#PRIV[@]} GitHub App, đặt GITHUB_APP_NAME"; exit 1; fi
  GH_APP_UUID="${PRIV[0]:-}"
fi
if [[ -z "$GH_APP_UUID" ]]; then
  say "CHỜ" "chưa có GitHub App của Coolify (PM tạo: runbook GH-01 mục 1) → dừng"
  exit 0
fi
say "CÓ" "GitHub App của Coolify: $(jq -r --arg u "$GH_APP_UUID" '.[]|select(.uuid==$u)|.name' <<<"$APPS_JSON")"

EXISTING=$(api GET /applications)

# make_app NAME DOCKERFILE PORT HOST HEALTH PREVIEW_PREFIX WATCH
make_app() {
  local name="$1" dockerfile="$2" port="$3" host="$4" health="$5" prefix="$6" watch="$7"
  local uuid
  uuid=$(jq -r --arg n "$name" '.[]|select(.name==$n)|.uuid' <<<"$EXISTING" | head -1)
  local tpl="${prefix}-pr-{{pr_id}}.${ROOT_DOMAIN}"
  if [[ -n "$uuid" ]]; then
    say "CÓ" "app $name"
  else
    will "app $name ← $REPO@$BRANCH ($dockerfile, port $port, https://$host, health $health, 512 MB / 1 CPU)"
    if [[ "$MODE" == apply ]]; then
      uuid=$(api POST /applications/private-github-app "$(jq -nc \
        --arg s "$SERVER_UUID" --arg p "$PROJECT_UUID" --arg e "$ENV_NAME" --arg g "$GH_APP_UUID" \
        --arg r "$REPO" --arg b "$BRANCH" --arg n "$name" --arg d "$dockerfile" --arg port "$port" \
        --arg dom "https://$host" --arg h "$health" --arg w "$watch" \
        '{server_uuid:$s,project_uuid:$p,environment_name:$e,github_app_uuid:$g,git_repository:$r,git_branch:$b,
          name:$n,build_pack:"dockerfile",base_directory:"/",dockerfile_location:$d,ports_exposes:$port,domains:$dom,
          health_check_enabled:true,health_check_path:$h,watch_paths:$w,is_auto_deploy_enabled:true,
          is_force_https_enabled:true,limits_memory:"512m",limits_cpus:"1",instant_deploy:false}')" | jq -r .uuid)
    fi
  fi
  # health_check_host 127.0.0.1: wget (busybox) của Alpine đổi "localhost" thành ::1 (IPv6),
  # Next.js chỉ nghe 0.0.0.0 → healthcheck bị từ chối kết nối.
  will "preview $name: https://$tpl, chặn PR từ fork; healthcheck qua 127.0.0.1"
  if [[ "$MODE" == apply ]]; then
    api PATCH "/applications/$uuid" "$(jq -nc --arg t "$tpl" \
      '{is_preview_deployments_enabled:true,is_pr_deployments_public_enabled:false,preview_url_template:$t,
        health_check_host:"127.0.0.1"}')" >/dev/null
  fi
}

make_app pm-api "/apps/api/Dockerfile" 3001 "api-pm.$ROOT_DOMAIN" /health api-pm \
  $'apps/api/**\npackages/**\npnpm-lock.yaml'
make_app pm-console "/apps/console/Dockerfile" 3000 "pm.$ROOT_DOMAIN" /api/health pm \
  $'apps/console/**\npackages/**\npnpm-lock.yaml'

say "TIẾP" "deploy đầu tiên chạy khi merge PR GH-01 vào $BRANCH (auto-deploy)"
echo "== Xong ($MODE)."
