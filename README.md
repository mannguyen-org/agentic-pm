# Agentic PM Studio

Hệ thống quản lý dự án phần mềm với AI agent: **PM ra quyết định**, các agent (Analyst, BA, Architect…) làm việc theo lịch và dừng ở 7 gate để PM duyệt. Chạy trên một VPS với Coolify, mã nguồn trên GitHub, báo cáo 18:00 qua Telegram.

| Tài liệu | Dùng khi |
| --- | --- |
| [`docs/runbook/SYSTEM.md`](docs/runbook/SYSTEM.md) | **Dựng lại hệ thống từ đầu**, restart, scale runner, xử lý job treo |
| [`docs/runbook/`](docs/runbook/) | Chi tiết từng thành phần (một file một việc, vd. `RUN-05-sandbox.md`) |
| [`docs/design/design.md`](docs/design/design.md) | Thiết kế (kiến trúc, state machine, gate) |
| [`docs/plan/tasks.md`](docs/plan/tasks.md) · [`PROGRESS.md`](PROGRESS.md) | Kế hoạch, tiến độ |
| [`docs/decisions/`](docs/decisions/) | ADR (một VPS, Garage thay MinIO, hostname một cấp, runner ngoài Coolify) |
| [`CLAUDE.md`](CLAUDE.md) | Quy trình làm việc cho Claude Code (`/next`, `/task <ID>`, `/review`) |

## Kiến trúc

```
Trình duyệt ──► pm-console (Next.js) ──► pm-api (NestJS) ──► PostgreSQL 16
                                            │   ▲             Garage (S3, file yêu cầu/artifact)
                                            ▼   │
                                          Redis 7 (BullMQ) ◄── runner (VPS, ngoài Coolify)
                                                                 └─ Claude Code headless trong sandbox
pm-hermes (Telegram) ──► GET /reports/daily (18:00)
Coolify Scheduled Tasks ──► CLI trong pm-api (daily-run 08:00, rework-run 13:00…)
```

| Thư mục | Nội dung |
| --- | --- |
| `apps/api` | NestJS + Prisma (PostgreSQL), BullMQ, OpenAPI ở `/docs` |
| `apps/console` | Next.js 15, client sinh từ OpenAPI (orval, `src/api/generated`: không sửa tay) |
| `apps/runner` | Worker nhận job từ Redis, chạy Claude Code headless, gửi log/kết quả về API |
| `packages/shared` | Type, zod schema, state machine task/gate, prompt (dùng chung) |
| `packages/github-app` | GitHub App: token, tạo repo, PR, ghim skill |
| `infra/` | Script Coolify (`coolify/`), runner VPS (`runner/`), Hermes (`hermes/`), E2E (`e2e/`), VPS (`vps/`) |

## Chạy trên máy dev

Cần: **Node 22**, **pnpm 10** (`corepack enable`), Docker (cho Postgres và Redis).

```bash
pnpm i
```

```bash
docker compose -f docker-compose.dev.yml up -d
```

Postgres (`localhost:5432`, user/mật khẩu `postgres`, DB `agentic_pm` và `agentic_pm_test`) và Redis (`localhost:6379`). Mật khẩu này chỉ dùng local.

```bash
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/agentic_pm
export REDIS_URL=redis://localhost:6379
export JWT_SECRET=dev-secret-at-least-32-characters-long
export AUTH_ENCRYPTION_KEY=$(openssl rand -base64 32)
```

Build trước (sinh Prisma client và build `packages/shared`; thiếu bước này `db:seed` báo `Cannot find module '../generated/prisma/client.js'`):

```bash
pnpm build
```

```bash
pnpm --filter @agentic-pm/api db:migrate && pnpm --filter @agentic-pm/api db:seed
```

```bash
pnpm --filter @agentic-pm/api start
```

API ở `http://localhost:3001` (OpenAPI: `/docs`, mặc định bật khi không phải production). Terminal khác:

```bash
pnpm --filter @agentic-pm/console dev
```

Console ở `http://localhost:3000`, tự gọi API `http://localhost:3001`. Tạo tài khoản PM (email, mật khẩu, 2FA):

```bash
pnpm --filter @agentic-pm/api pm:setup
```

Giữ nguyên `AUTH_ENCRYPTION_KEY` giữa các lần chạy, đổi khoá thì phải chạy lại `pm:setup`. Runner local: xem `docs/runbook/RUN-02-runner.md` (cần service token role `runner` và tài khoản Claude).

## Lệnh

| Lệnh | Việc |
| --- | --- |
| `pnpm lint` · `pnpm typecheck` · `pnpm format:check` | Kiểm mã (CI chạy cả ba) |
| `pnpm test` | Unit + integration. Test tích hợp cần `DATABASE_URL=…/agentic_pm_test` và `REDIS_URL`, thiếu thì tự bỏ qua |
| `pnpm test:coverage` | Như trên, kèm ngưỡng coverage (CI) |
| `pnpm --filter @agentic-pm/console test:e2e` | Playwright console (API giả lập) |
| `pnpm test:e2e:full` | E2E cả hệ thống bằng Docker: API, console, runner giả, GitHub giả (`docs/runbook/QA-01-e2e.md`) |
| `pnpm build` | Build mọi app |
| `pnpm --filter @agentic-pm/api db:migrate` | Tạo/áp migration khi dev. **Không sửa migration đã chạy**, đổi schema thì tạo migration mới |
| `pnpm --filter @agentic-pm/api openapi:export` rồi `pnpm --filter @agentic-pm/console api:generate` | Sinh lại `openapi.json` và client console sau khi đổi endpoint (CI kiểm lệch) |

## Biến môi trường

Secret thật nằm ở Coolify (Shared Variables của project), GitHub Secrets, và `/etc/agentic-pm/runner.env` trên VPS (root, 600, ADR-004). **Không commit `.env` hay giá trị thật**; mẫu ở `.env.example` và `infra/runner/runner.env.example`. Test `env-docs` của API và runner đỏ nếu code đọc biến mới mà bảng dưới chưa có.

### pm-api

| Biến | Bắt buộc | Mặc định | Ý nghĩa |
| --- | --- | --- | --- |
| `DATABASE_URL` | Có (prod) | | `postgresql://…` |
| `REDIS_URL` | Có (prod) | | `redis://…`, hàng đợi BullMQ. Thiếu thì không giao việc cho runner được |
| `JWT_SECRET` | Có | | ≥ 32 ký tự, ký access token |
| `AUTH_ENCRYPTION_KEY` | Có | | Base64 của đúng 32 byte, mã hoá secret 2FA. Đổi = chạy lại `pm:setup` |
| `PORT` | | `3001` | |
| `NODE_ENV` | | `development` | `production` trên Coolify |
| `LOG_LEVEL` | | `info` | pino: `fatal` … `trace`, `silent` |
| `CORS_ORIGINS` | Có (prod) | | Origin của console, cách nhau dấu phẩy; cho phép mẫu `https://pm-pr-*.<domain>` cho preview |
| `CONSOLE_URL` | | origin đầu tiên của `CORS_ORIGINS` | URL console, dùng cho link trong báo cáo 18:00 |
| `DOCS_ENABLED` | | bật khi không phải production | `true`/`false`: mở `/docs` (OpenAPI) |
| `SOURCE_COMMIT` | | | Coolify tự đặt; hiện ở `/health` |
| `S3_ENDPOINT` · `S3_BUCKET` · `S3_ACCESS_KEY` · `S3_SECRET_KEY` | Đủ cả 4 hoặc không | | Garage (S3). Thiếu thì không upload file yêu cầu/artifact |
| `S3_PUBLIC_ENDPOINT` | | = `S3_ENDPOINT` | URL S3 trình duyệt và runner dùng cho link ký sẵn |
| `S3_REGION` | | `garage` | |
| `S3_FORCE_PATH_STYLE` | | `true` | |
| `GITHUB_ORG` | Có (prod) | | Org chứa repo dự án |
| `GITHUB_APP_ID` · `GITHUB_APP_PRIVATE_KEY_B64` | Đủ cả 2 hoặc không | | GitHub App (GH-02); key là PEM mã hoá base64 |
| `GITHUB_TEMPLATE_REPO` | | | Tên repo mẫu trong org để tạo repo dự án |
| `GITHUB_PM_LOGIN` | | | Login GitHub của PM, ghi vào `CODEOWNERS` của repo dự án |
| `GITHUB_API_URL` | | `https://api.github.com` | Chỉ đổi cho E2E (GitHub giả) |
| `SKILLS_REPO` | | | Repo skill trong org (`agentic-pm-skills`) |
| `QUEUE_PREFIX` | | `apm` | Prefix key BullMQ, phải khớp runner |
| `QUEUE_GLOBAL_CONCURRENCY` | | `4` | Số task chạy cùng lúc toàn hệ thống |
| `QUEUE_PROJECT_CONCURRENCY` | | `2` | Số task chạy cùng lúc mỗi dự án |
| `QUEUE_RETRY_BACKOFF_MS` | | `600000` | Thời gian chờ trước khi chạy lại task lỗi |
| `MONTHLY_BUDGET_USD` | | | Ngân sách tháng, hiện ở Dashboard |

### runner (`/etc/agentic-pm/runner.env` trên VPS)

| Biến | Bắt buộc | Mặc định | Ý nghĩa |
| --- | --- | --- | --- |
| `API_URL` | Có | | URL API runner gọi (qua gateway của runner, RUN-05) |
| `RUNNER_TOKEN` | Có | | Service token role `runner` |
| `REDIS_URL` | Có | | Cùng Redis với API (qua gateway) |
| `QUEUE_PREFIX` | | `apm` | Phải khớp API |
| `CLAUDE_CODE_OAUTH_TOKEN` hoặc `ANTHROPIC_API_KEY` | Một trong hai | | Tài khoản Claude |
| `RUNNER_CONCURRENCY` | | `1` | Số job chạy song song trong một runner (1–8), xem "Scale runner" |
| `WORKSPACES_DIR` | | `/workspaces` | Nơi clone repo cho mỗi run |
| `RUNNER_ID` · `HOSTNAME` | | tên máy | Tên runner trong log/heartbeat |
| `CLAUDE_BIN` | | `claude` | |
| `DISK_WARN_PCT` · `DISK_REFUSE_PCT` | | `80` · `90` | Cảnh báo / từ chối nhận job khi đĩa đầy |
| `HTTPS_PROXY` · `https_proxy` | | | Proxy egress allowlist (compose đặt sẵn) |

### pm-console

| Biến | Bắt buộc | Mặc định | Ý nghĩa |
| --- | --- | --- | --- |
| `API_PUBLIC_URL` | Có (prod) | `http://localhost:3001` khi dev | URL API trình duyệt gọi, đọc lúc chạy. Preview: `https://api-pm-pr-{pr}.<domain>` |

### pm-hermes (Telegram)

| Biến | Ý nghĩa |
| --- | --- |
| `PM_API` | URL API |
| `PM_REPORT_TOKEN` | Service token role `reporter` |
| `TELEGRAM_BOT_TOKEN` · `TELEGRAM_ALLOWED_USERS` · `TELEGRAM_HOME_CHANNEL` | Bot và chat ID của PM (`docs/runbook/REP-01-telegram.md`) |

## Deploy

| Thành phần | Cách deploy |
| --- | --- |
| pm-api, pm-console | Coolify tự build và deploy khi merge vào `main`; mỗi PR có preview `pm-pr-<số>` / `api-pm-pr-<số>` |
| runner | Ngoài Coolify (ADR-004): `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update` |
| pm-hermes | App Coolify riêng (`infra/coolify/rep-01-hermes.sh`) |
| Lịch chạy | Coolify Scheduled Tasks trên pm-api (`infra/coolify/sch-01-schedules.sh`) |

Không tự merge vào `main`: PM review PR. Agent không có quyền deploy production.
