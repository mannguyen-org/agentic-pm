# Danh sách công việc (backlog V1.0)

> Sinh từ kế hoạch `Agentic-PM-Studio-Ke-hoach-phat-trien.pdf`. Năng lực giả định 27h/tuần. Trạng thái cập nhật ở `PROGRESS.md`.

## Milestones

| Mốc | Nội dung | Hoàn thành | Tiêu chí |
|---|---|---|---|
| M0 | Nền tảng hạ tầng | 13/12/2026 | Coolify, GitHub, CI, VPS đã harden sẵn sàng |
| M1 | MVP-1: P0–P1 + Console + báo cáo | 01/02/2027 | Một yêu cầu thật thành PRD đã duyệt; báo cáo Telegram 18:00 chạy |
| M2 | MVP-2: Thiết kế (P2) | 05/03/2027 | Mock UI click được trên Coolify; G3 approve trên pilot |
| M3 | MVP-3: TDD + Test (P3–P4) | 25/03/2027 | 3 story merged qua TDD, E2E xanh, preview theo PR |
| M4 | MVP-4: Bảo mật, vận hành, phát hành (P5–P7) | 10/04/2027 | Pipeline bảo mật + rollback được diễn tập |
| M5 | V1.0 | 02/05/2027 | Dự án thật lên production qua đủ 7 gate |


## M0 · Nền tảng hạ tầng

### INF-01 · Harden VPS (1 máy, xem ADR-001)
> Đổi phạm vi ngày 02/12/2026: hệ thống chạy trên 1 VPS duy nhất, không có Server B. Xem `docs/decisions/ADR-001-single-vps.md`.
- **Thành phần:** INF (Hạ tầng: GitHub + Coolify + Server) · **Ước lượng:** 3h · **Lịch:** 07/12/2026 → 07/12/2026
- **Phụ thuộc:** —
- **Các bước:**
  - [x] Tạo user deploy, tắt SSH password, bật UFW + fail2ban, timezone OS Asia/Ho_Chi_Minh (`infra/vps/bootstrap.sh`)
  - [x] Xoá entry `server-b` trùng lặp trong Coolify, thu hồi key `server-b`
  - [x] Kiểm tra UFW không chặn dịch vụ đang chạy trên host
  - [x] Timezone Asia/Ho_Chi_Minh cho server `localhost` và instance trong Coolify
  - [x] Chặn port Coolify 8000/6001/6002 từ Internet (firewall Hostinger + `infra/vps/docker-user-firewall.sh`)
  - [ ] Đánh giá cấu hình VPS (hiện 2 vCPU / 8 GB), lên kế hoạch nâng ≥ 4 vCPU / 16 GB trước RUN-05
- **DoD:** `infra/vps/verify.sh` không có FAIL; Coolify chỉ còn server `localhost` (xanh) và chạy được container test

### INF-02 · GitHub org + monorepo
- **Thành phần:** INF (Hạ tầng: GitHub + Coolify + Server) · **Ước lượng:** 4h · **Lịch:** 08/12/2026 → 09/12/2026
- **Phụ thuộc:** —
- **Các bước:**
  - [ ] Tạo GitHub Organization, bật 2FA bắt buộc
  - [ ] Monorepo agentic-pm: apps/console, apps/api, apps/runner, packages/shared (pnpm + Turborepo)
  - [ ] ESLint, Prettier, TS strict, commitlint (Conventional Commits)
  - [ ] Branch protection main: PR + CI xanh
- **DoD:** Clone mới → pnpm i && pnpm build chạy được

### INF-03 · CI GitHub Actions
- **Thành phần:** INF (Hạ tầng: GitHub + Coolify + Server) · **Ước lượng:** 4h · **Lịch:** 09/12/2026 → 10/12/2026
- **Phụ thuộc:** INF-02
- **Các bước:**
  - [ ] Workflow ci.yml: lint, typecheck, test, coverage
  - [ ] Build Docker image 3 app, push GHCR (tag sha + latest)
  - [ ] Cache pnpm + Docker layer
  - [ ] Dependabot cho npm + GitHub Actions
- **DoD:** PR mới chạy CI < 8 phút, image có trên GHCR

### INF-04 · Coolify project agentic-pm
- **Thành phần:** INF (Hạ tầng: GitHub + Coolify + Server) · **Ước lượng:** 5h · **Lịch:** 10/12/2026 → 12/12/2026
- **Phụ thuộc:** INF-01
- **Các bước:**
  - [ ] Tạo project agentic-pm, env production
  - [ ] Tạo PostgreSQL 16, Redis 7 (AOF), MinIO (one-click)
  - [ ] Shared Variables: DATABASE_URL, REDIS_URL, S3_*, ANTHROPIC_API_KEY
  - [ ] DNS: pm.<domain>, api-pm.<domain>, s3-pm.<domain> (một cấp, ADR-003)
  - [ ] Bật backup Postgres hằng ngày 02:30 → S3 off-site
- **DoD:** Kết nối được DB/Redis/MinIO từ container test; backup đầu tiên thành công

### GH-01 · Kết nối Coolify ↔ GitHub App
- **Thành phần:** GH (Tích hợp GitHub) · **Ước lượng:** 3h · **Lịch:** 12/12/2026 → 12/12/2026
- **Phụ thuộc:** INF-03, INF-04
- **Các bước:**
  - [ ] Tạo GitHub App của Coolify (Sources → GitHub App) cho org
  - [ ] Deploy api + console 'hello' từ repo, auto-deploy khi push main
  - [ ] Bật Preview Deployments thử trên repo, mẫu URL một cấp `pm-pr-{{pr_id}}.<domain>` (ADR-003)
- **DoD:** Push main → Coolify tự deploy; PR → có preview URL (một cấp, SSL hợp lệ qua Cloudflare)

### GH-02 · GitHub App 'agentic-pm-bot'
- **Thành phần:** GH (Tích hợp GitHub) · **Ước lượng:** 3h · **Lịch:** 12/12/2026 → 13/12/2026
- **Phụ thuộc:** INF-02
- **Các bước:**
  - [ ] Tạo GitHub App riêng cho agent: quyền Contents RW, Pull requests RW, Checks R, Actions R, Metadata R, Administration RW (tạo repo)
  - [ ] Webhook secret + private key lưu ở Coolify env
  - [ ] Hàm lấy installation token ngắn hạn theo từng repo
- **DoD:** Script tạo được installation token và đọc repo test


## M1 · MVP-1: P0–P1 + Console + báo cáo

### DB-01 · Schema Prisma v1
- **Thành phần:** DB (Database & mô hình dữ liệu) · **Ước lượng:** 5h · **Lịch:** 13/12/2026 → 13/12/2026
- **Phụ thuộc:** INF-04
- **Các bước:**
  - [ ] 13 bảng: project, phase, gate, task, agent_run, artifact, review, comment, question, agent_profile, skill_version, deployment, audit_log
  - [ ] Index cho status, project_id, created_at
  - [ ] Migration + seed (agent profiles, phase templates)
  - [ ] Script reset DB cho test
- **DoD:** prisma migrate deploy chạy trên Coolify; seed đầy đủ

### API-01 · Khung NestJS
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 4h · **Lịch:** 14/12/2026 → 15/12/2026
- **Phụ thuộc:** DB-01
- **Các bước:**
  - [ ] Module hoá: config, health, logger (pino), error filter
  - [ ] Swagger/OpenAPI tự sinh tại /docs
  - [ ] Healthcheck /health dùng cho Coolify
  - [ ] Docker multi-stage, user non-root
- **DoD:** api-pm.<domain>/health trả 200; /docs hiển thị

### API-02 · Xác thực & phân quyền
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 6h · **Lịch:** 15/12/2026 → 17/12/2026
- **Phụ thuộc:** API-01
- **Các bước:**
  - [ ] Login PM + TOTP 2FA (otplib), session JWT 15 phút + refresh
  - [ ] Service token cho scheduler, runner, reporter (scope riêng)
  - [ ] Guard theo role: pm / scheduler / runner / reporter(read-only)
  - [ ] Rate limit login
- **DoD:** Test: reporter token gọi POST bị 403

### API-03 · Module Projects & Requirements
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 5h · **Lịch:** 17/12/2026 → 18/12/2026
- **Phụ thuộc:** API-02
- **Các bước:**
  - [ ] CRUD project, upload tài liệu yêu cầu lên MinIO (presigned URL)
  - [ ] Questions: tạo/sửa/trả lời, blocking flag
  - [ ] Sinh 8 phase P0–P7 + 7 gate khi tạo dự án
- **DoD:** Tạo dự án qua API sinh đủ phase/gate

### API-04 · Workflow engine: state machine Task
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 10h · **Lịch:** 19/12/2026 → 20/12/2026
- **Phụ thuộc:** API-03
- **Các bước:**
  - [ ] Định nghĩa trạng thái và transition (draft→queued→running→awaiting_review→…)
  - [ ] Guard: phụ thuộc depends_on, khoá phase, budget
  - [ ] Domain events (task.queued, run.completed…)
  - [ ] Unit test phủ 100% transition
- **DoD:** Mọi transition không hợp lệ bị từ chối; coverage 100%

### API-05 · Phase & Gate engine
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 8h · **Lịch:** 20/12/2026 → 22/12/2026
- **Phụ thuộc:** API-04
- **Các bước:**
  - [ ] phase-templates.yaml: task mặc định cho từng phase (skill, agent, input)
  - [ ] Gate checklist dạng JSON, tự tick các mục đo được (CI, coverage, số lỗ hổng)
  - [ ] Approve gate → sinh task phase kế tiếp
  - [ ] Request changes / reject cấp gate
- **DoD:** Approve G1 sinh đúng task P1 theo template

### API-06 · Reviews, comments & feedback
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 6h · **Lịch:** 23/12/2026 → 24/12/2026
- **Phụ thuộc:** API-04
- **Các bước:**
  - [ ] Endpoint approve / request-changes / reject
  - [ ] Comment gắn artifact + anchor (dòng/vùng)
  - [ ] Đóng gói feedback thành markdown cho lần chạy sau
- **DoD:** Rework job nhận đủ feedback của PM

### API-07 · Audit log
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 3h · **Lịch:** 25/12/2026 → 25/12/2026
- **Phụ thuộc:** API-04
- **Các bước:**
  - [ ] Interceptor ghi mọi hành động ghi dữ liệu (IP client lấy từ `CF-Connecting-IP`, ADR-003)
  - [ ] Bảng append-only (revoke UPDATE/DELETE)
  - [ ] API tra cứu audit theo dự án
- **DoD:** Mọi quyết định của PM có dấu vết

### RUN-01 · Queue BullMQ
- **Thành phần:** RUN (Queue & Agent Runner) · **Ước lượng:** 6h · **Lịch:** 26/12/2026 → 26/12/2026
- **Phụ thuộc:** API-04
- **Các bước:**
  - [ ] Job schema (taskId, skill, model, budget, feedback)
  - [ ] Concurrency: toàn hệ thống 4, mỗi dự án 2 (group/lock)
  - [ ] Priority: rework > deadline > priority
  - [ ] Retry 2 lần, backoff 10 phút; dead-letter → blocked
- **DoD:** Test tải 20 job: không vượt giới hạn song song

### RUN-02 · Runner skeleton
- **Thành phần:** RUN (Queue & Agent Runner) · **Ước lượng:** 6h · **Lịch:** 27/12/2026 → 27/12/2026
- **Phụ thuộc:** RUN-01, GH-02
- **Các bước:**
  - [ ] Worker nhận job, tạo workspace /workspaces/<run>
  - [ ] Clone repo bằng installation token, tạo branch agent/<task>
  - [ ] Heartbeat Redis 30s, dọn workspace sau khi chạy
- **DoD:** Runner clone + tạo branch trên repo test

### RUN-03 · Chạy Claude Code headless
- **Thành phần:** RUN (Queue & Agent Runner) · **Ước lượng:** 8h · **Lịch:** 28/12/2026 → 30/12/2026
- **Phụ thuộc:** RUN-02
- **Các bước:**
  - [ ] Ghép prompt 5 lớp: profile, skill, CLAUDE.md, task, feedback
  - [ ] claude -p … --output-format stream-json, --max-turns, --allowedTools
  - [ ] Parse stream → đẩy event về API (log realtime)
  - [ ] Timeout 45/90 phút, cancel từ UI, giới hạn token
- **DoD:** Một task mẫu chạy xong, log hiện realtime

### RUN-04 · Xử lý kết quả run
- **Thành phần:** RUN (Queue & Agent Runner) · **Ước lượng:** 6h · **Lịch:** 30/12/2026 → 02/01/2027
- **Phụ thuộc:** RUN-03
- **Các bước:**
  - [ ] Đọc .agent/result.json (summary, pr_url, open_questions)
  - [ ] Commit, push, mở PR qua GitHub API
  - [ ] Upload artifact không thuộc git lên MinIO
  - [ ] Ghi tokens_in/out, cost_usd; task → awaiting_review
- **DoD:** Run hoàn tất có PR + artifact + chi phí

### RUN-05 · Sandbox runner trên VPS dùng chung
> Runner chạy chung host với Coolify và production (ADR-001), nên cách ly và giới hạn tài nguyên là bắt buộc.
- **Thành phần:** RUN (Queue & Agent Runner) · **Ước lượng:** 6h · **Lịch:** 02/01/2027 → 03/01/2027
- **Phụ thuộc:** RUN-04, INF-01
- **Các bước:**
  - [ ] Container non-root, read-only rootfs trừ workspace, `cap_drop: ALL`, `no-new-privileges`
  - [ ] Không mount docker.sock; service postgres-test/redis-test trong compose
  - [ ] Network riêng cho runner, không gắn vào network `coolify`; chỉ thấy API, Redis, MinIO
  - [ ] Egress allowlist (Claude API, GitHub, npm, pypi) qua proxy
  - [ ] Giới hạn `cpus`/`mem_limit`/`pids_limit` cho runner và service test; 1 replica, BullMQ concurrency 1
  - [ ] Dọn `/workspaces` sau mỗi run; cảnh báo disk ≥ 80%
- **DoD:** Runner không truy cập được Internet ngoài allowlist; một run nặng không làm Console/API chậm quá ngưỡng (đo trong QA-02)

### SKL-01 · Repo agentic-pm-skills
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 4h · **Lịch:** 03/01/2027 → 03/01/2027
- **Phụ thuộc:** RUN-03
- **Các bước:**
  - [ ] Cấu trúc skills/<tên>/SKILL.md, templates/, scripts/
  - [ ] Semver + CHANGELOG cho từng skill
  - [ ] Runner mount theo git SHA; API đồng bộ bảng skill_version
  - [ ] Bộ eval: input mẫu + tiêu chí chấm
- **DoD:** Đổi version skill không ảnh hưởng run đang chạy

### GH-03 · Bootstrap repo dự án
- **Thành phần:** GH (Tích hợp GitHub) · **Ước lượng:** 4h · **Lịch:** 04/01/2027 → 05/01/2027
- **Phụ thuộc:** GH-02
- **Các bước:**
  - [ ] Template repo project-template (CLAUDE.md, docs/, CI, Dockerfile)
  - [ ] Tạo repo từ template qua API generate
  - [ ] Branch protection, labels, PR template, CODEOWNERS
- **DoD:** Tạo dự án trên Console → repo mới đủ cấu trúc

### SKL-02 · Skill req-clarify (P0)
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 6h · **Lịch:** 05/01/2027 → 07/01/2027
- **Phụ thuộc:** SKL-01
- **Các bước:**
  - [ ] Khung phân tích: mục tiêu, actor, chức năng, dữ liệu, tích hợp, NFR, ràng buộc
  - [ ] Output: analysis.md, completeness-matrix.md, questions.md
  - [ ] Chấm thử trên 3 bộ yêu cầu mẫu
- **DoD:** Phát hiện ≥ 80% điểm thiếu đã cài sẵn trong bộ mẫu

### SKL-03 · Skill kickoff-docs (P1)
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 7h · **Lịch:** 07/01/2027 → 09/01/2027
- **Phụ thuộc:** SKL-02
- **Các bước:**
  - [ ] Templates: charter, PRD, stories .feature (Gherkin), plan, risks, RACI
  - [ ] Kiểm tra mỗi story có AC
  - [ ] Chấm thử trên 2 baseline
- **DoD:** 100% story có Given/When/Then

### UI-01 · Khung Console
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 6h · **Lịch:** 09/01/2027 → 10/01/2027
- **Phụ thuộc:** API-02
- **Các bước:**
  - [x] Mock UI Liquid Glass cho các màn chính cho desktop, tablet, phone (mọi màn trong sitemap); PM duyệt trước khi code
  - [x] Next.js 15 App Router, Tailwind, shadcn/ui
  - [x] Đăng nhập + 2FA, layout sidebar
  - [x] Client API sinh từ OpenAPI (orval) + TanStack Query
- **DoD:** Đăng nhập được, gọi API có type

### UI-02 · Dashboard
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 6h · **Lịch:** 10/01/2027 → 11/01/2027
- **Phụ thuộc:** UI-01
- **Các bước:**
  - [x] 4 KPI, bảng dự án (phase, %, chờ duyệt)
  - [x] Widget Review Inbox, lịch hôm nay
  - [x] Nút Run now
- **DoD:** Số liệu khớp DB

### UI-03 · Wizard tạo dự án
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 6h · **Lịch:** 11/01/2027 → 13/01/2027
- **Phụ thuộc:** UI-01, API-03
- **Các bước:**
  - [x] 5 bước: Thông tin → Yêu cầu → Stack & Coolify → Agent & Budget → Xác nhận
  - [x] Upload kéo thả lên MinIO (thực tế: Garage S3, ADR-002)
  - [x] Tạo & chạy ngay (Run now P0)
- **DoD:** Tạo dự án end-to-end từ UI

### UI-04 · Chi tiết dự án
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 8h · **Lịch:** 13/01/2027 → 16/01/2027
- **Phụ thuộc:** UI-02
- **Các bước:**
  - [x] Stepper P0–P7 + gate
  - [x] Tab Board (kanban theo trạng thái), Yêu cầu & Q&A, Artifacts
  - [x] Nút Approve Gate, Pause
  - [x] Trang danh sách dự án `/projects` (bổ sung 22/12: bị sót khỏi kế hoạch ban đầu)
- **DoD:** Trạng thái cập nhật không cần reload (polling/SSE)

### UI-05 · Màn hình duyệt
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 10h · **Lịch:** 16/01/2027 → 17/01/2027
- **Phụ thuộc:** UI-04, API-06
- **Các bước:**
  - [x] Viewer Markdown + Mermaid, diff PR (GitHub API)
  - [x] Comment inline theo dòng
  - [x] Checklist gate, tóm tắt agent, chi phí run
  - [x] Approve / Request changes / Reject
- **DoD:** Duyệt 1 task trong < 3 click

### UI-06 · Agent Runs & log realtime
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 5h · **Lịch:** 17/01/2027 → 19/01/2027
- **Phụ thuộc:** UI-01, RUN-03
- **Các bước:**
  - [x] Danh sách run, lọc theo dự án/trạng thái
  - [x] Log stream qua SSE
  - [x] Cancel / Retry
- **DoD:** Log trễ < 2 giây

### SCH-01 · Scheduler
- **Thành phần:** SCH (Scheduler (lịch chạy)) · **Ước lượng:** 4h · **Lịch:** 19/01/2027 → 20/01/2027
- **Phụ thuộc:** RUN-01
- **Các bước:**
  - [x] CLI trong api: daily-run, rework-run, watchdog, nightly-scan
  - [x] Coolify Scheduled Tasks: 0 8 * * *, 0 13 * * *, */15 * * * *, 0 2 * * * (script `infra/coolify/sch-01-schedules.sh`, đã apply 22/12)
  - [x] Bảng job_execution lưu lịch sử chạy
  - [x] `POST /jobs/:job/run` (Run now), `GET /jobs/executions`; Dashboard hiện trạng thái lịch thật (bổ sung 22/12)
  - [x] Console chịu API cũ hơn: thiếu trường thì hiện "–", không sập (sự cố `/projects` 22/12)
- **DoD:** Lịch 08:00 tự giao job; watchdog gỡ được run treo

### REP-01 · Hermes + Telegram
- **Thành phần:** REP (Báo cáo Hermes → Telegram) · **Ước lượng:** 6h · **Lịch:** 20/01/2027 → 22/01/2027
- **Phụ thuộc:** API-05
- **Các bước:**
  - [ ] Bot Telegram (BotFather), giới hạn chat ID của PM (PM làm tay, checklist trong runbook REP-01)
  - [ ] Deploy hermes-agent trên Coolify, volume ~/.hermes (`/opt/data`; app tạo tay + `infra/coolify/rep-01-hermes.sh`)
  - [x] Endpoint /reports/daily (token read-only) + fetch_report.py
  - [x] hermes cron 0 18 * * * --deliver telegram (`infra/hermes/register-cron.sh`, `--no-agent`: gửi nguyên văn, không LLM)
- **DoD:** 18:00 nhận báo cáo đúng định dạng

### QA-01 · E2E test của Console
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 5h · **Lịch:** 22/01/2027 → 23/01/2027
- **Phụ thuộc:** UI-05
- **Các bước:**
  - [x] Playwright: đăng nhập 2FA → tạo dự án → duyệt G1
  - [x] Chạy trong GitHub Actions với stack docker compose
  - [x] Fake runner để test không tốn token
- **DoD:** E2E xanh trong CI

### QA-02 · Pilot 1: P0–P1 trên yêu cầu thật
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 8h · **Lịch:** 23/01/2027 → 29/01/2027
- **Phụ thuộc:** QA-01, SKL-03, SCH-01, REP-01
- **Các bước:**
  - [ ] Chọn 1 yêu cầu thật (ẩn danh hoá)
  - [ ] Chạy P0 → G1 → P1 → G2 qua hệ thống
  - [ ] Đo: first-pass rate, chi phí, thời gian chờ duyệt
- **DoD:** Có PRD đã duyệt sinh ra từ hệ thống

### SKL-04 · Tinh chỉnh skill sau Pilot 1
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 5h · **Lịch:** 30/01/2027 → 30/01/2027
- **Phụ thuộc:** QA-02
- **Các bước:**
  - [ ] Gom feedback PM → sửa SKILL.md/templates
  - [ ] Nâng version, chạy lại eval
- **DoD:** First-pass rate P0–P1 ≥ 50%

### DOC-01 · Runbook hệ thống v1
- **Thành phần:** DOC (Tài liệu) · **Ước lượng:** 3h · **Lịch:** 30/01/2027 → 31/01/2027
- **Phụ thuộc:** QA-02
- **Các bước:**
  - [ ] README cài đặt, biến môi trường
  - [ ] Runbook: restart, scale runner, xử lý job treo
- **DoD:** Người khác dựng lại được hệ thống từ tài liệu

### BUF-1 · Buffer M1
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 6h · **Lịch:** 31/01/2027 → 01/02/2027
- **Phụ thuộc:** SKL-04
- **Các bước:**
  - [ ] Dự phòng phát sinh
- **DoD:** —


## M2 · MVP-2: Thiết kế (P2)

### SKL-05 · Skill system-design
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 10h · **Lịch:** 01/02/2027 → 15/02/2027
- **Phụ thuộc:** SKL-04
- **Các bước:**
  - [ ] C4 L1–L3, sequence, ERD bằng Mermaid (mmdc kiểm tra render)
  - [ ] ADR theo template
  - [ ] openapi.yaml + Spectral lint
  - [ ] Kế hoạch triển khai Coolify (env, DB, domain)
- **DoD:** Mermaid render 100%, Spectral 0 error

### SKL-06 · Skill ui-design
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 10h · **Lịch:** 16/02/2027 → 19/02/2027
- **Phụ thuộc:** SKL-05
- **Các bước:**
  - [ ] Design tokens, sitemap, user flow
  - [ ] Mock HTML/Tailwind cho mọi màn hình theo story
  - [ ] Playwright chụp screenshot từng màn
  - [ ] Build static site cho preview
- **DoD:** Mock phủ 100% story, có screenshot

### SKL-07 · Skill threat-model
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 5h · **Lịch:** 19/02/2027 → 20/02/2027
- **Phụ thuộc:** SKL-05
- **Các bước:**
  - [ ] STRIDE theo từng data flow
  - [ ] Sinh security requirement gắn vào story
- **DoD:** Mọi data flow được đánh giá

### SKL-08 · Skill consistency-check
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 4h · **Lịch:** 20/02/2027 → 21/02/2027
- **Phụ thuộc:** SKL-06, SKL-07
- **Các bước:**
  - [ ] Đối chiếu ERD ↔ OpenAPI ↔ mock ↔ story
  - [ ] Báo cáo lệch, phân loại blocking
- **DoD:** Phát hiện lệch cài sẵn trong bộ test

### CF-01 · Coolify API client
- **Thành phần:** CF (Tích hợp Coolify API) · **Ước lượng:** 5h · **Lịch:** 21/02/2027 → 21/02/2027
- **Phụ thuộc:** API-01
- **Các bước:**
  - [ ] Client TypeScript: projects, environments, applications, databases, deployments
  - [ ] Retry + log mọi call vào audit
  - [ ] Test với instance thật trên project sandbox
- **DoD:** Tạo/xoá app thử qua API thành công

### CF-02 · Tự tạo hạ tầng cho dự án khách
- **Thành phần:** CF (Tích hợp Coolify API) · **Ước lượng:** 8h · **Lịch:** 22/02/2027 → 24/02/2027
- **Phụ thuộc:** CF-01, GH-03
- **Các bước:**
  - [ ] Tạo Coolify project cust-<code> với env preview/staging/production
  - [ ] DB riêng mỗi env + backup S3
  - [ ] Gắn domain staging/prod, liên kết repo GitHub
  - [ ] Deploy mock UI thành static app để PM click thử
- **DoD:** Tạo dự án → hạ tầng 3 env sẵn sàng

### GH-04 · Webhooks GitHub
- **Thành phần:** GH (Tích hợp GitHub) · **Ước lượng:** 5h · **Lịch:** 24/02/2027 → 26/02/2027
- **Phụ thuộc:** GH-02, API-05
- **Các bước:**
  - [ ] Nhận pull_request, check_suite, workflow_run, push
  - [ ] Xác thực HMAC X-Hub-Signature-256
  - [ ] Cập nhật task/gate (CI xanh, PR merged)
- **DoD:** PR merged → task tự cập nhật

### UI-07 · Artifact viewer nâng cao
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 5h · **Lịch:** 26/02/2027 → 27/02/2027
- **Phụ thuộc:** UI-05
- **Các bước:**
  - [ ] Gallery screenshot mock, mở preview
  - [ ] OpenAPI viewer (Redoc), ERD/C4 render
  - [ ] So sánh version artifact
- **DoD:** Duyệt G3 không cần rời Console

### QA-03 · Pilot P2 → G3
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 6h · **Lịch:** 27/02/2027 → 03/03/2027
- **Phụ thuộc:** SKL-08, CF-02, UI-07
- **Các bước:**
  - [ ] Chạy thiết kế cho dự án pilot
  - [ ] PM duyệt, đo số vòng rework
- **DoD:** G3 được approve trên dự án pilot

### BUF-2 · Buffer M2
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 5h · **Lịch:** 04/03/2027 → 05/03/2027
- **Phụ thuộc:** QA-03
- **Các bước:**
  - [ ] Dự phòng phát sinh
- **DoD:** —


## M3 · MVP-3: TDD + Test (P3–P4)

### SKL-09 · Skill tdd-implement + CI template
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 12h · **Lịch:** 05/03/2027 → 07/03/2027
- **Phụ thuộc:** BUF-2
- **Các bước:**
  - [ ] SKILL.md Red→Green→Refactor theo từng AC
  - [ ] Workflow ci.yml cho dự án: lint, typecheck, test, coverage ≥ 80%
  - [ ] Kiểm tra thứ tự commit test: trước feat:
  - [ ] PR template: bảng AC → test
- **DoD:** 3 story mẫu đi qua TDD, CI xanh

### SKL-10 · Skill code-review
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 6h · **Lịch:** 07/03/2027 → 09/03/2027
- **Phụ thuộc:** SKL-09
- **Các bước:**
  - [ ] Review qua GitHub Review API (comment theo dòng)
  - [ ] Checklist: bảo mật, hiệu năng, test, quy ước
  - [ ] Điểm chất lượng ghi vào agent_run
- **DoD:** Bắt được lỗi cài sẵn trong PR mẫu

### GH-05 · Preview deployment theo PR
- **Thành phần:** GH (Tích hợp GitHub) · **Ước lượng:** 4h · **Lịch:** 09/03/2027 → 10/03/2027
- **Phụ thuộc:** CF-02, GH-04
- **Các bước:**
  - [ ] Bật preview trên app staging của Coolify (GitHub App)
  - [ ] Lấy URL preview từ webhook/Coolify API, gắn vào task
  - [ ] Tự xoá preview khi PR đóng
- **DoD:** Mỗi PR có link preview trong màn hình duyệt

### API-08 · Lập lịch theo phụ thuộc
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 4h · **Lịch:** 11/03/2027 → 12/03/2027
- **Phụ thuộc:** API-04
- **Các bước:**
  - [ ] Đồ thị depends_on giữa story
  - [ ] Chỉ queue task có phụ thuộc đã approved
  - [ ] Hiển thị đường găng trên Board
- **DoD:** Không bao giờ chạy story khi story phụ thuộc chưa xong

### SKL-11 · Skill test-automation
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 10h · **Lịch:** 12/03/2027 → 14/03/2027
- **Phụ thuộc:** SKL-09
- **Các bước:**
  - [ ] Playwright E2E map 1:1 với AC
  - [ ] API test + contract test (Schemathesis với openapi.yaml)
  - [ ] Báo cáo HTML upload MinIO
- **DoD:** AC → test 1:1, báo cáo có trên Console

### SKL-12 · Skill perf-test
- **Thành phần:** SKL (Thư viện Skills) · **Ước lượng:** 4h · **Lịch:** 14/03/2027 → 14/03/2027
- **Phụ thuộc:** SKL-11
- **Các bước:**
  - [ ] Script k6 theo NFR
  - [ ] Báo cáo p95/p99, so với ngưỡng
- **DoD:** Kết luận đạt/không đạt NFR

### API-09 · Quản lý ngân sách & chi phí
- **Thành phần:** API (Orchestrator API & Workflow engine) · **Ước lượng:** 6h · **Lịch:** 15/03/2027 → 16/03/2027
- **Phụ thuộc:** RUN-04, REP-01
- **Các bước:**
  - [ ] Budget theo task / dự án / tháng
  - [ ] Cảnh báo 80% (Telegram), dừng ở 100%
  - [ ] Tab Chi phí trên Console
- **DoD:** Run bị chặn khi hết budget

### QA-04 · Pilot P3–P4
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 6h · **Lịch:** 17/03/2027 → 23/03/2027
- **Phụ thuộc:** SKL-12, GH-05
- **Các bước:**
  - [ ] Implement 3 story qua TDD trên dự án pilot
  - [ ] E2E trên staging, duyệt G4, G5
- **DoD:** 3 story merged, E2E xanh

### BUF-3 · Buffer M3
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 5h · **Lịch:** 24/03/2027 → 25/03/2027
- **Phụ thuộc:** QA-04
- **Các bước:**
  - [ ] Dự phòng phát sinh
- **DoD:** —


## M4 · MVP-4: Bảo mật, vận hành, phát hành (P5–P7)

### SEC-01 · Skill security-review + workflow
- **Thành phần:** SEC (Pipeline bảo mật cho dự án) · **Ước lượng:** 10h · **Lịch:** 25/03/2027 → 27/03/2027
- **Phụ thuộc:** BUF-3
- **Các bước:**
  - [ ] GitHub Actions: Semgrep, Gitleaks, Trivy (fs + image), OSV-Scanner
  - [ ] Xuất SARIF + JSON, upload MinIO
  - [ ] Phân loại Critical/High/Medium/Low
- **DoD:** Scan đủ 4 loại trên repo pilot

### SEC-02 · DAST OWASP ZAP
- **Thành phần:** SEC (Pipeline bảo mật cho dự án) · **Ước lượng:** 5h · **Lịch:** 28/03/2027 → 28/03/2027
- **Phụ thuộc:** SEC-01
- **Các bước:**
  - [ ] ZAP baseline chạy trong runner nhắm vào staging
  - [ ] Lọc false positive theo allowlist
- **DoD:** Báo cáo ZAP có trên Console

### SEC-03 · Tổng hợp findings → task fix
- **Thành phần:** SEC (Pipeline bảo mật cho dự án) · **Ước lượng:** 6h · **Lịch:** 28/03/2027 → 30/03/2027
- **Phụ thuộc:** SEC-02
- **Các bước:**
  - [ ] Gộp kết quả, khử trùng lặp
  - [ ] Tự tạo task fix ở P3 cho Critical/High
  - [ ] Gate G6 tự tick khi 0 Critical/High
- **DoD:** Finding High sinh task fix tự động

### UI-08 · Tab Security
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 4h · **Lịch:** 30/03/2027 → 31/03/2027
- **Phụ thuộc:** SEC-03
- **Các bước:**
  - [ ] Bảng findings, lọc mức độ
  - [ ] Ghi nhận exception có lý do + người duyệt
- **DoD:** PM xem/duyệt exception trên UI

### OPS-01 · Skill ops-readiness
- **Thành phần:** OPS (Vận hành, giám sát & phát hành) · **Ước lượng:** 10h · **Lịch:** 01/04/2027 → 03/04/2027
- **Phụ thuộc:** SEC-03
- **Các bước:**
  - [ ] Hardening Dockerfile, healthcheck, resource limit
  - [ ] Cấu hình backup qua Coolify + thử restore vào DB tạm
  - [ ] Runbook + rollback plan theo template
- **DoD:** Restore thử thành công, runbook đủ mục

### OPS-02 · Giám sát
- **Thành phần:** OPS (Vận hành, giám sát & phát hành) · **Ước lượng:** 5h · **Lịch:** 03/04/2027 → 04/04/2027
- **Phụ thuộc:** OPS-01
- **Các bước:**
  - [ ] Deploy Uptime Kuma + GlitchTip (one-click)
  - [ ] Monitor tự tạo theo dự án
  - [ ] Alert về Telegram
- **DoD:** Tắt app staging → nhận alert < 2 phút

### UI-09 · Tab Deployments
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 4h · **Lịch:** 04/04/2027 → 05/04/2027
- **Phụ thuộc:** CF-02
- **Các bước:**
  - [ ] Lịch sử deploy theo env, trạng thái từ Coolify
  - [ ] Nút deploy staging; deploy prod khoá tới khi G6
- **DoD:** Không deploy prod được khi G6 chưa approve

### OPS-03 · Skill release + rollback
- **Thành phần:** OPS (Vận hành, giám sát & phát hành) · **Ước lượng:** 10h · **Lịch:** 05/04/2027 → 08/04/2027
- **Phụ thuộc:** OPS-02, UI-09
- **Các bước:**
  - [ ] Semver, changelog (Conventional Commits), GitHub Release
  - [ ] Backup DB trước deploy
  - [ ] Deploy prod qua Coolify API, smoke test @smoke
  - [ ] Fail → redeploy image trước + báo Telegram
- **DoD:** Diễn tập rollback thành công

### OPS-04 · Skill ops-monitor + báo cáo tuần
- **Thành phần:** OPS (Vận hành, giám sát & phát hành) · **Ước lượng:** 5h · **Lịch:** 08/04/2027 → 10/04/2027
- **Phụ thuộc:** OPS-03
- **Các bước:**
  - [ ] Tổng hợp uptime/lỗi/hằng ngày cho P7
  - [ ] Hermes cron 30 8 * * 1 báo cáo tuần
- **DoD:** Báo cáo tuần đến đúng giờ

### BUF-4 · Buffer M4
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 5h · **Lịch:** 10/04/2027 → 10/04/2027
- **Phụ thuộc:** OPS-04
- **Các bước:**
  - [ ] Dự phòng phát sinh
- **DoD:** —


## M5 · V1.0

### HRD-01 · Security review chính hệ thống
- **Thành phần:** HRD (Hardening bảo mật hệ thống) · **Ước lượng:** 8h · **Lịch:** 11/04/2027 → 12/04/2027
- **Phụ thuộc:** BUF-4
- **Các bước:**
  - [ ] Chạy pipeline SEC trên repo agentic-pm
  - [ ] Test prompt injection bằng tài liệu yêu cầu độc hại
  - [ ] Đặt Console sau Cloudflare Access
  - [ ] Rà soát quyền GitHub App, token, Coolify
- **DoD:** 0 Critical/High; injection không vượt sandbox

### HRD-02 · Diễn tập backup/restore
- **Thành phần:** HRD (Hardening bảo mật hệ thống) · **Ước lượng:** 3h · **Lịch:** 12/04/2027 → 13/04/2027
- **Phụ thuộc:** HRD-01
- **Các bước:**
  - [ ] Restore Postgres + MinIO từ S3 vào môi trường tạm
  - [ ] Đo RTO/RPO
- **DoD:** RTO < 1 giờ, RPO < 24 giờ

### QA-05 · Load & chaos test
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 5h · **Lịch:** 13/04/2027 → 15/04/2027
- **Phụ thuộc:** HRD-01
- **Các bước:**
  - [ ] 20 job đồng thời, đo hàng đợi
  - [ ] Kill runner giữa chừng → watchdog retry
  - [ ] Mất kết nối Claude API → backoff
- **DoD:** Không mất job, không double-run

### UI-10 · Hoàn thiện UI
- **Thành phần:** UI (PM Console (giao diện)) · **Ước lượng:** 6h · **Lịch:** 15/04/2027 → 17/04/2027
- **Phụ thuộc:** HRD-01
- **Các bước:**
  - [ ] Trang Agents & Skills, Schedules, Settings
  - [ ] Responsive cho mobile (duyệt trên điện thoại)
  - [ ] Empty/error states
- **DoD:** Duyệt được trên mobile

### DOC-02 · Tài liệu người dùng
- **Thành phần:** DOC (Tài liệu) · **Ước lượng:** 5h · **Lịch:** 17/04/2027 → 17/04/2027
- **Phụ thuộc:** UI-10
- **Các bước:**
  - [ ] Hướng dẫn PM
  - [ ] Hướng dẫn viết skill mới
  - [ ] Cập nhật runbook v2
- **DoD:** Đủ 3 tài liệu

### QA-06 · Pilot 2: dự án thật end-to-end
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 24h · **Lịch:** 18/04/2027 → 01/05/2027
- **Phụ thuộc:** DOC-02, QA-05, HRD-02
- **Các bước:**
  - [ ] Chạy P0 → P7 cho 1 dự án nhỏ thật
  - [ ] Lên production trên Coolify
  - [ ] Theo dõi 1 tuần sau phát hành
- **DoD:** Dự án lên production qua đủ 7 gate

### REL-1 · Retro + phát hành V1.0
- **Thành phần:** QA (Kiểm thử hệ thống & Pilot) · **Ước lượng:** 3h · **Lịch:** 02/05/2027 → 02/05/2027
- **Phụ thuộc:** QA-06
- **Các bước:**
  - [ ] Retro, đo KPI
  - [ ] Tag v1.0.0, backlog V1.1
- **DoD:** V1.0 phát hành
