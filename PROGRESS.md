# PROGRESS

Cập nhật sau mỗi việc. Trạng thái: `todo` · `doing` · `review` · `done` · `blocked`.

| ID | Việc | Mốc | Kế hoạch xong | Trạng thái | Giờ thực tế | Ghi chú |
|---|---|---|---|---|---|---|
| INF-01 | Harden VPS (1 máy, ADR-001) | M0 | 07/12/2026 | done | | PM duyệt 11/12, PR #1 đã merge. DoD đạt 02/12: verify.sh không FAIL, chỉ còn server localhost, whoami chạy qua Traefik (HTTP 200). Chặn thêm 8000/6001/6002. Còn mở: nâng VPS ≥4 vCPU/16 GB trước RUN-05 (ADR-001). PR #1 |
| INF-02 | GitHub org + monorepo | M0 | 09/12/2026 | done | ~1,5h (Claude) | PR #2 đã merge 11/12. DoD đạt. PM đổi sang phương án b: repo public để bật branch protection (checklist mục 2–3, docs/ops/INF-02-github-checklist.md). Còn tay: 2FA org, đổi visibility, ruleset main. |
| INF-03 | CI GitHub Actions | M0 | 10/12/2026 | done | ~1,5h (Claude) | PR #4 merge 11/12. CI PR 2m37s–2m59s (< 8 phút). Job Docker trên main push GHCR xanh (package private, PM xác nhận ở tab Packages). Dependabot: thêm cooldown 3 ngày, giữ @types/node major 22. |
| INF-04 | Coolify project agentic-pm | M0 | 12/12/2026 | done | ~3h (Claude) | PR #7 merge 12/12. DoD đạt: container test kết nối được Postgres (accepting connections), Redis (PONG), Garage (403); backup đầu success, file có trên R2. Verify 16 PASS. Garage thay MinIO (ADR-002). DNS đổi sang một cấp (ADR-003): PM tạo api-pm, s3-pm. |
| GH-01 | Kết nối Coolify ↔ GitHub App | M0 | 12/12/2026 | done | ~2,5h (Claude) | PM duyệt 13/12, PR #10, #11 đã merge. GitHub App Coolify (chỉ repo agentic-pm), app pm-api + pm-console deploy OK: 2 URL /health trả 200, SSL qua Cloudflare. Auto-deploy khi merge main OK. Sửa healthcheck host 127.0.0.1 (wget Alpine ưu tiên IPv6). Preview kiểm bằng PR thử #12: pm-pr-12 trả 200, bot comment link, đóng PR thì preview tự xoá. Lưu ý: lần đầu app phải deploy tay (watch paths). Còn mở (M0): bảo vệ `main` bằng ruleset Active hoặc classic branch protection (PM tạm hoãn 13/12); đã bật 2FA org, secret scanning + push protection, chỉ squash merge, tự xoá branch. |
| GH-02 | GitHub App 'agentic-pm-bot' | M0 | 13/12/2026 | done | ~2h (Claude) | PR #9 merge 13/12. DoD đạt: smoke 4 PASS (token thu hẹp 1 repo, đọc repo private + README, token read bị chặn ghi 403). packages/github-app TDD 8 test. App + 4 biến Coolify (env production). Webhook tắt, bật ở GH-04. |
| DB-01 | Schema Prisma v1 | M1 | 13/12/2026 | done | ~3,5h (Claude) | PM duyệt 13/12, PR #13 đã merge. DoD đạt: migrate status "up to date" trên production, seed 11 agent profile (chạy 2 lần vẫn 11, qua scheduled task tạm, đã xoá). Prisma 7.10.1, 15 bảng (PM duyệt 13/12: +customer, +task_dependency, audit_log chỉ ghi thêm bằng trigger), UUID v7, CHECK review đúng 1 đích, task không tự phụ thuộc. Mẫu phase/gate + agent profile ở packages/shared/lifecycle.ts (TDD). Seed idempotent 11 agent profile. db:reset chỉ cho DB local/*_test. CI có Postgres 16, test tích hợp 7 ca. Coolify: DATABASE_URL chỉ production (xoá bản preview Coolify tự tạo), migrate deploy chạy khi container khởi động (pre-deploy của Coolify chạy trong container cũ nên không dùng). Image api 274→727 MB vì có Prisma CLI (tối ưu sau). |
| API-01 | Khung NestJS | M1 | 15/12/2026 | done | ~2,5h (Claude) | PM duyệt 14/12, PR #14 đã merge. DoD đạt: api-pm /health 200 (commit khớp d822f68), /health/ready 200, /docs hiển thị (kiểm bằng Chromium). Config zod (lỗi không in giá trị), logger nestjs-pino (request id, che header/secret), error filter thống nhất (Prisma P2002/P2003→409, P2025→404, 500 không lộ chi tiết), PrismaService theo vòng đời Nest, /health (liveness, không DB) + /health/ready (SELECT 1), Swagger /docs + /docs-json, helmet, CORS từ CORS_ORIGINS. TDD: 28 test mới (unit + e2e Supertest, có Postgres). @nestjs/swagger giữ 11.x (12.x cần Nest 12). Coolify: CORS_ORIGINS cho pm-api. |
| API-02 | Xác thực & phân quyền | M1 | 17/12/2026 | done | ~4h (Claude) | PM duyệt 14/12, PR #15 đã merge. Production: /docs 404, /auth/me 401, PM tạo bằng pm-setup (audit auth.pm.setup). DoD đạt ở test: reporter token gọi POST → 403 (e2e Supertest + Postgres). PM đăng nhập một bước email + mật khẩu (argon2id) + TOTP (otplib, chặn dùng lại mã), access JWT 15 phút, refresh cookie httpOnly/Strict xoay vòng, sống 12h, dùng lại → thu hồi cả họ. Service token scheduler/runner/reporter (lưu SHA-256). Guard toàn cục mặc định chặn, @Public/@Roles, reporter chỉ GET. Throttler 5/15 phút/IP + khoá tài khoản sau 5 lần sai. Audit log. CLI pm-setup. /docs tắt ở production. Migration api02_auth (3 bảng). 95 test API xanh. Cần chạy infra/coolify/api-02-secrets.sh TRƯỚC khi merge. |
| API-03 | Module Projects & Requirements | M1 | 18/12/2026 | done | ~3,5h (Claude) | PM duyệt 14/12, PR #16 đã merge. Production: commit e482c3a chạy, /projects 401, CORS bucket pm.mndev.io 200 / origin lạ 403. DoD đạt ở test: POST /projects sinh đủ 8 phase P0–P7 (P0 active) + 7 gate G1–G7 có checklist, trong một transaction (e2e Supertest + Postgres). GET/PATCH project, không có DELETE (3a). Questions open→sent→answered, blocking, runner tạo được. Upload yêu cầu bằng presigned PUT lên Garage, complete kiểm size/type + sha256, presigned GET (1a); bảng requirement_file (2a, migration mới); PDF/DOCX/MD/TXT/PNG/JPG/WEBP ≤ 50 MB (4a). API tự đặt CORS bucket theo CORS_ORIGINS. Đã thử với Garage v2.5.0 thật (local): PUT 200, sai Content-Type 403, sha256 khớp. Audit log mọi thao tác ghi. 148 test xanh. Hạ tầng: infra/coolify/api-03-storage.sh (S3 vars, domain s3-pm cho Garage). Repo/Coolify project cho dự án để GH-03. |
| API-04 | Workflow engine: state machine Task | M1 | 20/12/2026 | done | ~3h (Claude) | PM duyệt 14/12, PR #17 đã merge. DoD đạt ở test: 9 trạng thái × 11 sự kiện × 3 role, mọi transition không hợp lệ bị từ chối (409, sai role 403); task-machine.ts (shared) coverage 100%, src/tasks 100% statements/functions/lines. Guard: phụ thuộc approved, khoá phase, ngân sách token dự án (4a); retry tối đa 2 rồi block, unblock/requeue đặt lại attempt (3a). Outbox domain_event ghi cùng transaction (1a), audit mọi transition. API: POST/GET/PATCH task, POST /tasks/:id/transitions (2a), allowedEvents theo role; chặn vòng phụ thuộc; khoá lạc quan (2 runner cùng start → 1 thắng). Migration mới api04_task_workflow. Runbook docs/runbook/API-04-tasks.md. Phát outbox để RUN-01. |
| API-05 | Phase & Gate engine | M1 | 22/12/2026 | done | ~3h (Claude) | PM duyệt 14/12, PR #18 đã merge. DoD đạt ở test: hoàn tất P0, approve G1 → P0 approved, P1 active, currentPhase P1, sinh đúng task ba/kickoff-docs (queued), có review + domain event + audit. E2E đi hết G1…G7 tới P7, mỗi phase đúng task template. Template là hằng số TS ở shared (1a); tạo dự án sinh luôn task P0; task qua guard thì queued, chờ phụ thuộc thì draft (2a). Checklist có key/auto: G1 câu hỏi blocking tự đếm, G4–G7 (CI, coverage, review blocker, preview, E2E, bug, lỗ hổng, smoke) tự tick qua POST /gates/:id/metrics; mục khác PM tick tay. Phase tự sang awaiting_gate khi mọi task xong. Request changes tạo task làm lại, phase về active (3a); reject = No-Go, dự án paused, có reopen (4a). Khoá phase FOR UPDATE: 2 PM approve cùng lúc chỉ 1 thắng. Migration api05_gate_engine (gate.metrics + chuyển checklist cũ). shared gate-engine/phase-tasks 100%; src/gates, workflow, tasks 100% statements/functions/lines. Runbook docs/runbook/API-05-gates.md. Nối webhook CI/quét để GH-xx/SEC-xx. |
| API-06 | Reviews, comments & feedback | M1 | 24/12/2026 | done | ~2,5h (Claude) | PM duyệt 14/12, PR #19 đã merge. DoD đạt ở test: request changes kèm feedback + 3 comment trên 2 artifact (dòng, khoảng dòng, vùng mock) → requeue → runner GET /tasks/:id/feedback nhận markdown đủ nhận xét, comment, đường dẫn + phiên bản artifact, vị trí; vòng 2 gồm cả hai vòng, mới nhất trước (2a). POST /tasks/:id/{approve, request-changes, reject} ghi review + comment cùng transaction; transitions cùng luật (1a): request_changes cần feedback/comment, reject cần lý do. Anchor có cấu trúc, zod ở shared (3a); comment gửi cùng quyết định (4a); artifact phải cùng dự án. Review Inbox GET /reviews (task awaiting_review theo ưu tiên + thời gian chờ, gate chờ duyệt). Migration api06_review_check (CHECK task_id/gate_id). shared review-feedback.ts 100%; src/reviews 100% statements/functions/lines. Runbook docs/runbook/API-06-reviews.md. Runner gọi /feedback để RUN-xx. |
| API-07 | Audit log | M1 | 25/12/2026 | done | ~1,5h (Claude) | PM duyệt 15/12, PR #20 đã merge. DoD đạt ở test: một vòng đời dự án (tạo/sửa dự án, câu hỏi gửi/trả lời, task tạo/sửa/queue, request changes/approve/reject task, gate checklist/metrics/reject/reopen/approve) → mọi request có dòng audit đúng actor, IP từ CF-Connecting-IP, requestId, project_id. Migration api07_audit_context: cột ip/request_id/project_id + trigger tự gắn dự án theo entity + backfill (2a). Ngữ cảnh request qua AsyncLocalStorage, writeAudit không đổi chữ ký. AuditInterceptor chỉ ghi http.* khi route chưa ghi audit nghiệp vụ (1a); 403 ghi auth.forbidden. GET /projects/:id/audit (PM, reporter; 4a) lọc action/actor/entity/from/to, phân trang cursor. Append-only: trigger DB-01 + test UPDATE/DELETE bị chặn; REVOKE để HRD (3a, cần role app không phải owner). src/audit 100% statements/functions/lines. Runbook docs/runbook/API-07-audit.md. |
| RUN-01 | Queue BullMQ | M1 | 26/12/2026 | done | ~2h (Claude) | PM duyệt 15/12, PR #21 đã merge. DoD đạt ở test (Postgres + Redis thật): 20 job trên 3 dự án, worker giả concurrency 10 → tối đa 4 run song song toàn hệ thống, 2 mỗi dự án, mỗi task chạy đúng 1 lần. Dispatcher trong API (1a): đếm chỗ trong Postgres (running + queued đã giao), advisory lock, ưu tiên rework > deadline > priority (shared queue.ts, 100%), BullMQ global concurrency làm chốt cứng. Retry qua state machine (2a): fail → retry sau 10 phút (not_before) → hết 2 lượt hoặc budget_exceeded → blocked (dead-letter). Dispatch sau mỗi transition + POST /queue/dispatch (PM, scheduler) + hẹn giờ hết backoff (3a). Job: model/budget theo agent_profile, timeout 45/90, feedback khi rework. Migration run01_queue_dispatch (task.dispatched_at, not_before). Redis trong CI (4a). src/queue 100% statements/functions/lines. Runbook docs/runbook/RUN-01-queue.md. Chưa bật REDIS_URL cho pm-api tới RUN-02. |
| RUN-02 | Runner skeleton | M1 | 27/12/2026 | done | ~2.5h (Claude) | PM duyệt 15/12, PR #22 đã merge. DoD đạt ở test với git remote thật (bare repo cục bộ): job BullMQ → start → workspace /workspaces/<job> → clone → branch agent/<task> → push → complete, workspace đã dọn. Rework checkout lại branch có sẵn. 1a: API giữ key GitHub App, runner xin token 1 repo qua POST /tasks/:id/repo-access (role runner, audit repo.access, 503 khi chưa cấu hình). 2a: git CLI, token qua GIT_CONFIG_*, lỗi đã che token. 3a: heartbeat Redis TTL 90s / 30s. Executor giữ chỗ (RUN-03 thay bằng Claude). Runner 100% statements/functions/lines, src/github 100%. Dockerfile cài git. Runbook docs/runbook/RUN-02-runner.md. Còn: PM chạy smoke với agentic-pm-sandbox; chưa deploy runner tới RUN-03 (4a). |
| RUN-03 | Chạy Claude Code headless | M1 | 30/12/2026 | done | ~3h (Claude) | PM duyệt 15/12, PR #23 đã merge. DoD đạt ở test với Claude giả (CI không tốn token): job → mở run → prompt 5 lớp → Claude stream-json → log về API theo lô 0,5s → SSE nhận < 2s → push → finish → complete. 1a: log trong Postgres (run_event) + Redis pub/sub, GET /runs/:id/stream (SSE, Last-Event-ID). 2c: CLAUDE_CODE_OAUTH_TOKEN (subscription) hoặc ANTHROPIC_API_KEY, đúng một; hết hạn mức → fail(failed) có log rõ. 3a: POST /tasks/:id/runs trả ngữ cảnh. 4a: cancel qua Redis (+ cờ trong phản hồi events) → fail(cancelled) → block ngay. Timeout 45/90, ngân sách token, SIGTERM→SIGKILL. Migration run03_run_event. Coverage 100% (shared prompt/run-events, api src/runs, runner). Image runner cài Claude Code 2.1.347. Runbook docs/runbook/RUN-03-claude.md. Smoke với Claude thật đạt 15/12 (PM chạy, subscription OAuth, Sonnet): log realtime theo giây, agent tự commit docs/smoke-run03.md, push branch lên agentic-pm-sandbox rồi xoá, ~8,8k token (~$0,06 ước tính). Lệnh Bash ngoài allowedTools bị Claude Code chặn đúng như mong muốn, agent chuyển sang Write. Chưa deploy runner tới RUN-05. |
| RUN-04 | Xử lý kết quả run | M1 | 02/01/2027 | doing | | PM duyệt kế hoạch 1a, 2a, 3a, 4a |
| RUN-05 | Sandbox runner trên VPS dùng chung | M1 | 03/01/2027 | todo | | |
| SKL-01 | Repo agentic-pm-skills | M1 | 03/01/2027 | todo | | |
| GH-03 | Bootstrap repo dự án | M1 | 05/01/2027 | todo | | |
| SKL-02 | Skill req-clarify (P0) | M1 | 07/01/2027 | todo | | |
| SKL-03 | Skill kickoff-docs (P1) | M1 | 09/01/2027 | todo | | |
| UI-01 | Khung Console | M1 | 10/01/2027 | todo | | |
| UI-02 | Dashboard | M1 | 11/01/2027 | todo | | |
| UI-03 | Wizard tạo dự án | M1 | 13/01/2027 | todo | | |
| UI-04 | Chi tiết dự án | M1 | 16/01/2027 | todo | | |
| UI-05 | Màn hình duyệt | M1 | 17/01/2027 | todo | | |
| UI-06 | Agent Runs & log realtime | M1 | 19/01/2027 | todo | | |
| SCH-01 | Scheduler | M1 | 20/01/2027 | todo | | |
| REP-01 | Hermes + Telegram | M1 | 22/01/2027 | todo | | |
| QA-01 | E2E test của Console | M1 | 23/01/2027 | todo | | |
| QA-02 | Pilot 1: P0–P1 trên yêu cầu thật | M1 | 29/01/2027 | todo | | |
| SKL-04 | Tinh chỉnh skill sau Pilot 1 | M1 | 30/01/2027 | todo | | |
| DOC-01 | Runbook hệ thống v1 | M1 | 31/01/2027 | todo | | |
| BUF-1 | Buffer M1 | M1 | 01/02/2027 | todo | | |
| SKL-05 | Skill system-design | M2 | 15/02/2027 | todo | | |
| SKL-06 | Skill ui-design | M2 | 19/02/2027 | todo | | |
| SKL-07 | Skill threat-model | M2 | 20/02/2027 | todo | | |
| SKL-08 | Skill consistency-check | M2 | 21/02/2027 | todo | | |
| CF-01 | Coolify API client | M2 | 21/02/2027 | todo | | |
| CF-02 | Tự tạo hạ tầng cho dự án khách | M2 | 24/02/2027 | todo | | |
| GH-04 | Webhooks GitHub | M2 | 26/02/2027 | todo | | |
| UI-07 | Artifact viewer nâng cao | M2 | 27/02/2027 | todo | | |
| QA-03 | Pilot P2 → G3 | M2 | 03/03/2027 | todo | | |
| BUF-2 | Buffer M2 | M2 | 05/03/2027 | todo | | |
| SKL-09 | Skill tdd-implement + CI template | M3 | 07/03/2027 | todo | | |
| SKL-10 | Skill code-review | M3 | 09/03/2027 | todo | | |
| GH-05 | Preview deployment theo PR | M3 | 10/03/2027 | todo | | |
| API-08 | Lập lịch theo phụ thuộc | M3 | 12/03/2027 | todo | | |
| SKL-11 | Skill test-automation | M3 | 14/03/2027 | todo | | |
| SKL-12 | Skill perf-test | M3 | 14/03/2027 | todo | | |
| API-09 | Quản lý ngân sách & chi phí | M3 | 16/03/2027 | todo | | |
| QA-04 | Pilot P3–P4 | M3 | 23/03/2027 | todo | | |
| BUF-3 | Buffer M3 | M3 | 25/03/2027 | todo | | |
| SEC-01 | Skill security-review + workflow | M4 | 27/03/2027 | todo | | |
| SEC-02 | DAST OWASP ZAP | M4 | 28/03/2027 | todo | | |
| SEC-03 | Tổng hợp findings → task fix | M4 | 30/03/2027 | todo | | |
| UI-08 | Tab Security | M4 | 31/03/2027 | todo | | |
| OPS-01 | Skill ops-readiness | M4 | 03/04/2027 | todo | | |
| OPS-02 | Giám sát | M4 | 04/04/2027 | todo | | |
| UI-09 | Tab Deployments | M4 | 05/04/2027 | todo | | |
| OPS-03 | Skill release + rollback | M4 | 08/04/2027 | todo | | |
| OPS-04 | Skill ops-monitor + báo cáo tuần | M4 | 10/04/2027 | todo | | |
| BUF-4 | Buffer M4 | M4 | 10/04/2027 | todo | | |
| HRD-01 | Security review chính hệ thống | M5 | 12/04/2027 | todo | | |
| HRD-02 | Diễn tập backup/restore | M5 | 13/04/2027 | todo | | |
| QA-05 | Load & chaos test | M5 | 15/04/2027 | todo | | |
| UI-10 | Hoàn thiện UI | M5 | 17/04/2027 | todo | | |
| DOC-02 | Tài liệu người dùng | M5 | 17/04/2027 | todo | | |
| QA-06 | Pilot 2: dự án thật end-to-end | M5 | 01/05/2027 | todo | | |
| REL-1 | Retro + phát hành V1.0 | M5 | 02/05/2027 | todo | | |
