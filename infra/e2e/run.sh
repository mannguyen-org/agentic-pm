#!/usr/bin/env bash
# QA-01: `pnpm test:e2e:full`: dựng hạ tầng, build api + runner + console, chạy Playwright full
# stack, rồi dọn container. Giữ container để debug: E2E_KEEP=1. Tham số thêm chuyển cho Playwright.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=infra/e2e/env.sh
source infra/e2e/env.sh
# shellcheck disable=SC2329 # gọi qua trap
down() { [ "${E2E_KEEP:-}" = 1 ] || $E2E_COMPOSE down -v >/dev/null 2>&1 || true; }
trap down EXIT

bash infra/e2e/up.sh
pnpm turbo run build --filter=@agentic-pm/api --filter=@agentic-pm/runner --filter=@agentic-pm/console
pnpm --filter @agentic-pm/console exec playwright test -c playwright.full.config.ts "$@"
