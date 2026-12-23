# shellcheck shell=bash
# QA-01: biến dùng chung cho up.sh, stack.sh (source file này). Toàn giá trị test cục bộ.
export E2E_COMPOSE="docker compose -f docker-compose.e2e.yml"
export E2E_API_PORT="${E2E_API_PORT:-4100}"
export E2E_CONSOLE_PORT="${E2E_CONSOLE_PORT:-3101}"
export E2E_GITHUB_PORT="${E2E_GITHUB_PORT:-4010}"
export E2E_DATABASE_URL="postgresql://postgres:postgres@localhost:5433/agentic_pm_e2e"
export E2E_REDIS_URL="redis://localhost:6380"
export E2E_S3_ENDPOINT="http://localhost:3900"
export E2E_S3_BUCKET="agentic-pm-e2e"
# Key Garage (định dạng GK + 24 hex, secret 64 hex), chỉ tồn tại trong container tmpfs.
export E2E_S3_KEY_ID="GK0000000000000000000000ee"
export E2E_S3_SECRET="e2e00000000000000000000000000000000000000000000000000000000000ff"
