#!/usr/bin/env bash
# QA-01: chạy stack E2E từ bản build (lệnh webServer của playwright.full.config.ts).
# Cần: hạ tầng đã lên (infra/e2e/up.sh) và đã build api, runner, console.
# Reset DB → seed PM + token runner → GitHub giả → API → runner giả → Console (foreground).
# Thoát (Playwright gửi SIGTERM) thì dừng mọi tiến trình con.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
# shellcheck source=infra/e2e/env.sh
source infra/e2e/env.sh
: "${E2E_PM_EMAIL:?}" "${E2E_PM_PASSWORD:?}" "${E2E_TOTP_SECRET:?}"

TMP=$(mktemp -d)
pids=()
# shellcheck disable=SC2329 # gọi qua trap
cleanup() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 143' TERM INT

# Khoá App GitHub dùng một lần cho GitHub giả (không kiểm chữ ký); secret API sinh ngẫu nhiên.
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$TMP/app.pem" 2>/dev/null
export NODE_ENV=test PORT="$E2E_API_PORT" LOG_LEVEL=warn
export DATABASE_URL="$E2E_DATABASE_URL" REDIS_URL="$E2E_REDIS_URL" QUEUE_PREFIX=e2e
JWT_SECRET=$(openssl rand -hex 32)
AUTH_ENCRYPTION_KEY=$(openssl rand -base64 32)
export JWT_SECRET AUTH_ENCRYPTION_KEY
export CORS_ORIGINS="http://localhost:$E2E_CONSOLE_PORT" CONSOLE_URL="http://localhost:$E2E_CONSOLE_PORT"
export S3_ENDPOINT="$E2E_S3_ENDPOINT" S3_REGION=garage S3_BUCKET="$E2E_S3_BUCKET"
export S3_ACCESS_KEY="$E2E_S3_KEY_ID" S3_SECRET_KEY="$E2E_S3_SECRET" S3_FORCE_PATH_STYLE=true
export GITHUB_ORG=e2e-org GITHUB_APP_ID=1 GITHUB_TEMPLATE_REPO=project-template
GITHUB_APP_PRIVATE_KEY_B64=$(base64 -w0 "$TMP/app.pem")
export GITHUB_APP_PRIVATE_KEY_B64
export GITHUB_API_URL="http://localhost:$E2E_GITHUB_PORT"

tsx() { "$ROOT/apps/api/node_modules/.bin/tsx" "$@"; }

echo "[stack] reset DB + seed"
seed_out=$(cd apps/api && tsx src/test/e2e-seed.ts)
RUNNER_TOKEN=$(printf '%s\n' "$seed_out" | sed -n 's/^RUNNER_TOKEN=//p')
[ -n "$RUNNER_TOKEN" ] || { echo "[stack] seed không trả token runner"; exit 1; }

FAKE_GITHUB_PORT="$E2E_GITHUB_PORT" tsx apps/api/src/test/fake-github.ts &
pids+=($!)

node apps/api/dist/main.js &
pids+=($!)
for i in $(seq 1 60); do
  curl -sf "http://localhost:$E2E_API_PORT/health" >/dev/null && break
  [ "$i" = 60 ] && { echo "[stack] API không lên"; exit 1; }
  sleep 1
done
echo "[stack] API :$E2E_API_PORT sẵn sàng"

API_URL="http://localhost:$E2E_API_PORT" RUNNER_TOKEN="$RUNNER_TOKEN" \
  tsx apps/runner/src/test/fake-runner.ts &
pids+=($!)

cd apps/console
API_PUBLIC_URL="http://localhost:$E2E_API_PORT" NODE_ENV=production \
  node_modules/.bin/next start --port "$E2E_CONSOLE_PORT" &
pids+=($!)
wait -n
echo "[stack] một tiến trình đã thoát, dừng stack"
exit 1
