# CLAUDE.md — Agentic PM Studio

## Dự án là gì
Hệ thống quản lý dự án phần mềm: **PM (Mẫn) ra quyết định**, các **AI agent** (Analyst, BA, Architect, Designer, Developer, Reviewer, Tester, Security, SRE, Release) làm việc theo lịch hằng ngày và dừng ở 7 gate để PM duyệt. Mọi thứ deploy trên **Coolify**, mã nguồn trên **GitHub**, báo cáo 18:00 qua **Hermes → Telegram**.

Tài liệu nguồn (đọc khi cần, không đọc hết mỗi lần):
- Thiết kế: `docs/design/design.md` (+ sơ đồ `docs/design/diagrams/*.mmd`)
- Kế hoạch & backlog: `docs/plan/tasks.md` (72 việc, ID dạng `API-04`)
- Tiến độ: `PROGRESS.md`
- PDF gốc: `docs/design/*.pdf`, `docs/plan/*.pdf` (dành cho người đọc)

## Stack
- Monorepo **pnpm + Turborepo**, TypeScript strict
  - `apps/api` — NestJS + Prisma (PostgreSQL 16), BullMQ (Redis 7)
  - `apps/console` — Next.js 15 (App Router), Tailwind, shadcn/ui, TanStack Query, client sinh từ OpenAPI (orval)
  - `apps/runner` — Node worker gọi Claude Code headless
  - `packages/shared` — types, zod schema, hằng số state machine
- Lưu trữ file: Garage (S3 API, ADR-002, thay MinIO). CI: GitHub Actions → GHCR. Deploy: Coolify.
- Test: Vitest (unit), Supertest (integration), Playwright (E2E).

## Lệnh thường dùng
```bash
pnpm i
pnpm dev                 # chạy tất cả app
pnpm test                # unit + integration
pnpm test:e2e            # Playwright
pnpm lint && pnpm typecheck
pnpm --filter api prisma migrate dev
docker compose -f docker-compose.dev.yml up -d   # postgres, redis, minio local
```
(Các lệnh trên sẽ có sau INF-02. Nếu chưa có, tạo đúng như vậy.)

## Cách làm việc (bắt buộc)
1. Mỗi lần làm **một việc theo ID** trong `docs/plan/tasks.md`. Đọc mục của ID đó (các bước, phụ thuộc, DoD) trước khi code.
2. Kiểm tra phụ thuộc trong `PROGRESS.md`. Nếu chưa `done` thì dừng lại, báo PM.
3. Tạo branch `feat/<ID>-<slug>` (ví dụ `feat/API-04-task-state-machine`).
4. **TDD cho domain logic** (state machine, gate, budget, scheduler, queue): viết test trước, chạy cho fail, rồi mới code.
5. **Mock UI trước khi code giao diện**: việc nào thêm hoặc đổi màn hình, hộp thoại, nút trên Console (kể cả bản sửa nhỏ) thì vẽ mock trước: thêm/sửa artboard trong canvas thiết kế Console (artifact trên claude.ai), gửi link cho PM. **Chờ PM duyệt mock** rồi mới code; code bám đúng mock đã duyệt.
6. Commit theo Conventional Commits, có ID: `feat(api): API-04 task state machine`.
7. Xong việc: chạy lint, typecheck, test. Cập nhật `PROGRESS.md` (trạng thái `review`, giờ thực tế, ghi chú). Tóm tắt cho PM: đã làm gì, DoD đạt chưa, việc tiếp theo.
8. Không tự merge vào `main`. PM review PR.

## Quy ước code
- Không dùng `any`. Validate input bằng zod hoặc class-validator.
- State machine của task nằm ở `packages/shared/src/task-state.ts`, dùng chung cho API và Console.
- Mọi hành động ghi dữ liệu của PM phải đi qua audit log.
- Không sửa migration đã chạy. Muốn đổi schema thì tạo migration mới.
- Endpoint mới phải có OpenAPI decorator và test.

## Bảo mật
- **Không bao giờ** đọc, in ra hay commit `.env`, private key, token. Dùng `.env.example`.
- Secrets thật nằm trong Coolify (Shared Variables) và GitHub Secrets.
- Runner: không mount `docker.sock`, chạy non-root, có egress allowlist (xem RUN-05).
- Ngoại lệ (ADR-004): secret của sandbox runner nằm trong `/etc/agentic-pm/runner.env` trên VPS (root, 600), không ở Coolify.
- Agent không có quyền deploy production. Chỉ Orchestrator gọi Coolify API, và chỉ sau khi G6 đã được approve.

## Việc hạ tầng làm tay
INF-01 (harden VPS), INF-04 (Coolify UI), GH-01, GH-02 (tạo GitHub App) cần thao tác trên web hoặc SSH. Với các việc này Claude viết checklist từng bước, viết script/IaC nếu có thể, rồi PM tự bấm.
