# Agentic PM Studio — Thiết kế hệ thống (v1.0)

> Bản Markdown của `Agentic-PM-Studio-Thiet-ke-he-thong.pdf` để Claude Code đọc nhanh.
> **Quyết định 01/12/2026: dùng GitHub thay cho Gitea** (GitHub App cho agent, GitHub Actions, GHCR, Preview Deployments của Coolify). Mọi chỗ nhắc Gitea bên dưới hiểu là GitHub.
> Sơ đồ nguồn Mermaid: `docs/design/diagrams/*.mmd`.

# 1. Tổng quan & nguyên tắc thiết kế

## 1.1 Mục tiêu

- Biến một yêu cầu thô của khách hàng thành sản phẩm chạy trên production. Toàn bộ chuỗi việc do AI agent làm, còn **PM là người duy nhất ra quyết định**.
- Mỗi ngày agent tự làm việc theo lịch, xong thì dừng lại chờ PM duyệt rồi mới làm tiếp.
- Mỗi bước gọi một **skill** chuẩn hoá và có version, nên kết quả nhất quán giữa các dự án.
- Bắt buộc có bước **kiểm duyệt bảo mật và sẵn sàng vận hành** trước khi phát hành.
- Báo cáo tiến độ tự động về Telegram mỗi ngày thông qua Hermes Agent.

## 1.2 Nguyên tắc thiết kế

| Nguyên tắc                 | Ý nghĩa trong hệ thống                                                                                                    |
|----------------------------|---------------------------------------------------------------------------------------------------------------------------|
| **Human-in-the-loop**      | Agent không bao giờ tự qua Gate. Chỉ Orchestrator được chuyển phase, và chỉ sau khi PM đã approve.                        |
| **Mọi output là artifact** | Tài liệu, diagram, mock, báo cáo đều có version, checksum và liên kết tới lần chạy agent đã sinh ra chúng.                |
| **Git là nguồn sự thật**   | Code và tài liệu dạng Markdown/Mermaid nằm trong repo dự án. Agent làm việc qua branch và PR.                             |
| **Coolify-native**         | Mọi thành phần là Application, Database hoặc Service của Coolify. Lịch chạy dùng Scheduled Tasks, deploy qua Coolify API. |
| **Least privilege**        | Agent chạy sandbox, mỗi dự án một token riêng. Chỉ Release agent được deploy production.                                  |
| **Quan sát được**          | Mỗi lần chạy lưu prompt, skill version, log, token và chi phí, nên có thể audit và chạy lại.                              |

## 1.3 Vai trò

| Vai trò             | Loại   | Trách nhiệm                                                                             | Model gợi ý   |
|---------------------|--------|-----------------------------------------------------------------------------------------|---------------|
| **Project Manager** | Người  | Tạo dự án, trả lời/chuyển câu hỏi cho khách, duyệt task và gate, ra quyết định Go/No-Go | —             |
| Analyst             | Agent  | Đọc yêu cầu, tìm điểm thiếu hoặc mâu thuẫn, soạn câu hỏi cho khách                      | Opus          |
| Business Analyst    | Agent  | PRD/SRS, user story, acceptance criteria, kế hoạch, risk register                       | Opus / Sonnet |
| Architect           | Agent  | Kiến trúc C4, sequence, ERD, ADR, OpenAPI                                               | Opus          |
| UI/UX Designer      | Agent  | Design system, wireframe, mock UI HTML có thể click thử                                 | Sonnet        |
| Developer           | Agent  | Implement theo TDD, mở PR                                                               | Sonnet        |
| Reviewer            | Agent  | Review code, kiểm tra coverage và chuẩn code                                            | Opus          |
| Tester              | Agent  | E2E, API, performance test và báo cáo chất lượng                                        | Sonnet        |
| Security            | Agent  | Threat model, chạy SAST/SCA/DAST/secrets scan, đánh giá rủi ro                          | Opus          |
| SRE / DevOps        | Agent  | Cấu hình Coolify, healthcheck, backup, monitoring, runbook                              | Sonnet        |
| Release             | Agent  | Tag, changelog, deploy, smoke test, rollback                                            | Sonnet        |
| Reporter            | Hermes | Tổng hợp tiến độ và gửi Telegram lúc 18:00                                              | Model rẻ      |

# 2. Kiến trúc tổng thể

![](diagrams/d1_arch.png)

Hình 2.1 – Kiến trúc tổng thể: Control Plane, Agent Plane, Delivery, lịch chạy và báo cáo

## 2.1 Thành phần

| Thành phần           | Công nghệ                          | Trách nhiệm                                                                      |
|----------------------|------------------------------------|----------------------------------------------------------------------------------|
| **PM Console**       | Next.js, Tailwind, shadcn/ui       | Giao diện quản lý: dashboard, dự án, review inbox, agent runs, skills, lịch chạy |
| **Orchestrator API** | NestJS (TypeScript), Prisma        | REST API, phân quyền, workflow engine (state machine phase/task/gate), audit log |
| **Queue**            | Redis + BullMQ                     | Hàng đợi job cho agent, retry, giới hạn số job song song, lock theo dự án        |
| **Agent Runner**     | Node + Claude Code CLI / Agent SDK | Nhận job, chuẩn bị workspace, nạp skill, chạy agent loop, đẩy kết quả            |
| **Database**         | PostgreSQL 16                      | Dữ liệu nghiệp vụ, trạng thái, chi phí, audit                                    |
| **Artifact store**   | MinIO (S3 API)                     | File không nằm trong git: ảnh mock, báo cáo scan, log đầy đủ, PDF                |
| **Git server**       | Gitea/Forgejo hoặc GitHub          | Mỗi dự án một repo, PR, CI (Gitea Actions / GitHub Actions)                      |
| **Scheduler**        | Coolify Scheduled Tasks            | Gọi `daily-run`, `rework-run`, `nightly-scan` theo cron                          |
| **Reporter**         | Hermes Agent (Nous Research)       | Cron 18:00: lấy JSON tiến độ, định dạng rồi gửi Telegram                         |

## 2.2 Luồng dữ liệu chính

1.  PM tạo dự án trên Console. Orchestrator tạo repo, project trên Coolify và các phase.
2.  Scheduler gọi `daily-run`. Orchestrator chọn các task *queued* rồi đẩy vào Redis.
3.  Agent Runner lấy job, clone repo, nạp skill và context, gọi Claude, commit, mở PR, upload artifact.
4.  Runner báo hoàn thành. Task chuyển sang *awaiting_review* và xuất hiện trong Review Inbox.
5.  PM duyệt. Khi đủ điều kiện, PM approve Gate và Orchestrator sinh task cho phase kế tiếp.
6.  Hermes gọi `/reports/daily` lúc 18:00 và gửi báo cáo về Telegram.

# 3. Triển khai trên Coolify

> **Cập nhật 02/12/2026 ([ADR-001](../decisions/ADR-001-single-vps.md)):** toàn bộ hệ thống chạy trên **một VPS** (VPS Hostinger hiện có). Không còn Server B: Agent Runner chạy chung host, được cách ly bằng sandbox và giới hạn tài nguyên (RUN-05). Sơ đồ dưới đây giữ nguyên các thành phần, chỉ khác là tất cả nằm trên cùng một máy.

> **Cập nhật 12/12/2026 ([ADR-002](../decisions/ADR-002-garage-thay-minio.md)):** artifact store dùng **Garage** (S3 API) thay MinIO, vì Coolify 4.7.10 không còn template MinIO. Mọi chỗ nhắc MinIO bên dưới hiểu là Garage.

> **Cập nhật 12/12/2026 ([ADR-003](../decisions/ADR-003-hostname-mot-cap.md)):** mọi hostname public chỉ **một cấp** dưới domain gốc (giữ proxy Cloudflare): `pm.<domain>`, `api-pm.<domain>`, `s3-pm.<domain>`. Preview theo PR và app của khách cũng theo quy tắc này.

Hệ thống dùng một VPS do Coolify quản lý (server `localhost`): chạy control plane, Agent Runner và app của khách. Agent build và test rất tốn CPU/RAM, nên runner bị giới hạn tài nguyên để không ảnh hưởng tới production.

VPS Hostinger · Coolify · Traefik + Let's Encrypt

Coolify Project: `agentic-pm` · Environment: production

pm-consoleApplication · Dockerfile

orchestrator-apiApplication · Dockerfile

hermes-agentApplication · Dockerfile

postgres-16Database

redis-7Database

minioOne-click Service

giteaOne-click Service

uptime-kumaOne-click Service

glitchtipOne-click Service

Coolify Project: `cust-<mã dự án>` (mỗi dự án khách hàng một project)

previewtheo PR · tự xoá khi merge

stagingbranch develop · DAST chạy ở đây

productionchỉ deploy sau G6

db riêng mỗi envDatabase + backup S3

▲ Runner gọi Orchestrator API, Redis, MinIO qua mạng Docker nội bộ (cùng host) ▲

Agent Runner · cùng VPS, sandbox (RUN-05)

agent-runner × nDocker Compose · replicas

postgres-test / redis-testservice tạm cho integration test

egress allowlistClaude API, Git, npm/pip

## 3.1 Mapping resource

| Resource         | Loại Coolify              | Domain            | Volume bền vững          | Healthcheck         |
|------------------|---------------------------|-------------------|--------------------------|---------------------|
| pm-console       | Application (Dockerfile)  | pm.\<domain\>     | —                        | `/api/health`       |
| orchestrator-api | Application (Dockerfile)  | api-pm.\<domain\> | —                        | `/health`           |
| agent-runner     | Docker Compose (cùng VPS) | không public      | `/workspaces` (tạm)      | heartbeat lên Redis |
| hermes-agent     | Application (Dockerfile)  | không public      | `~/.hermes`              | process             |
| postgres-16      | Database                  | nội bộ            | có · backup S3 hằng ngày | built-in            |
| redis-7          | Database                  | nội bộ            | có (AOF)                 | built-in            |
| garage (ADR-002) | Service                   | s3-pm.\<domain\>  | có                       | built-in            |
| gitea            | Service                   | git.\<domain\>    | có                       | built-in            |

## 3.2 Cấu hình & secrets

- **Shared Variables** ở cấp Team/Project chứa: `DATABASE_URL`, `REDIS_URL`, `S3_*`, `ANTHROPIC_API_KEY`, `GITEA_TOKEN`, `COOLIFY_API_TOKEN` (chỉ orchestrator dùng).
- Đặt timezone của server là `Asia/Ho_Chi_Minh` để cron của Scheduled Tasks chạy đúng giờ Việt Nam.
- Bật backup định kỳ cho database của Coolify lên S3 off-site (Backblaze/R2).
- Orchestrator dùng Coolify API (token) để tạo project/app, trigger deploy và đọc trạng thái deployment.

# 4. Vòng đời dự án & các Gate phê duyệt

![](diagrams/d3_lifecycle.png)

Hình 4.1 – 8 phase, 7 gate. Ô vàng là điểm PM duyệt. Khi bị trả về (request changes, bug, No-Go), task quay lại phase tương ứng.

## 4.1 Chi tiết từng phase

| Phase                     | Agent          | Skill                          | Đầu vào                              | Artifact đầu ra                                                                                                 | Gate |
|---------------------------|----------------|--------------------------------|--------------------------------------|-----------------------------------------------------------------------------------------------------------------|------|
| **P0 Intake**             | Analyst        | `req-clarify`                  | File yêu cầu, email, ghi chú meeting | `requirements/analysis.md`, ma trận độ đầy đủ, `questions.md` (blocking / non-blocking), giả định, glossary     | G1   |
| **P1 Khởi động**          | BA             | `kickoff-docs`                 | Requirement Baseline v1              | Project Charter, PRD/SRS, user story + acceptance criteria (Gherkin), NFR, WBS/milestone, risk register, RACI   | G2   |
| **P2 Thiết kế**           | Architect      | `system-design`                | PRD, NFR                             | C4 (Context/Container/Component), sequence diagram, ERD, ADR, OpenAPI 3.1, kế hoạch triển khai trên Coolify     | G3   |
|                           | UI/UX Designer | `ui-design`                    | User story, persona                  | Design tokens, sitemap, user flow, wireframe, mock HTML/Tailwind toàn bộ màn hình (deploy preview để click thử) |      |
|                           | Security       | `threat-model`                 | Kiến trúc, data flow                 | Threat model STRIDE, danh sách security requirement, phân loại dữ liệu                                          |      |
| **P3 Implement**          | Developer      | `tdd-implement`                | Story đã approve, thiết kế           | Code + unit/integration test, PR theo lát cắt dọc                                                               | G4   |
|                           | Reviewer       | `code-review`                  | PR                                   | Review comment, báo cáo coverage và chất lượng                                                                  |      |
| **P4 Kiểm thử**           | Tester         | `test-automation`, `perf-test` | Build staging, acceptance criteria   | Bộ Playwright E2E, API test, k6, test report, danh sách bug                                                     | G5   |
| **P5 Bảo mật & Vận hành** | Security       | `security-review`              | Repo, image, staging URL             | Báo cáo SAST/SCA/secrets/DAST/container, kế hoạch khắc phục                                                     | G6   |
|                           | SRE            | `ops-readiness`                | Cấu hình Coolify                     | Healthcheck, resource limit, backup + thử restore, alert, runbook, kế hoạch rollback                            |      |
| **P6 Phát hành**          | Release        | `release`                      | Go từ G6                             | Tag, changelog, release note, kết quả smoke test                                                                | G7   |
| **P7 Vận hành**           | SRE + Reporter | `ops-monitor`                  | Production                           | Báo cáo uptime/lỗi hằng ngày, đề xuất cải tiến                                                                  | —    |

## 4.2 Checklist duyệt cho từng Gate

| Gate          | Điều kiện để PM approve                                                                                                                               |
|---------------|-------------------------------------------------------------------------------------------------------------------------------------------------------|
| G1 Yêu cầu    | Không còn câu hỏi blocking · Phạm vi in/out rõ ràng · Có NFR (hiệu năng, bảo mật, khả dụng) · Có tiêu chí nghiệm thu ở mức tổng quát                  |
| G2 Tài liệu   | Mỗi story có acceptance criteria dạng Given/When/Then · Có ước lượng và milestone · Có risk register với owner · PRD đã được khách xác nhận (nếu cần) |
| G3 Thiết kế   | C4 + ERD + OpenAPI nhất quán với nhau · Mock UI phủ toàn bộ story · ADR cho các quyết định lớn · Threat model không còn rủi ro High chưa có biện pháp |
| G4 Code       | CI xanh · Coverage ≥ 80% ở code mới · Reviewer agent không còn comment mức blocker · Preview deployment chạy được                                     |
| G5 Chất lượng | E2E pass 100% luồng chính · Không còn bug Critical/High · Kết quả k6 đạt NFR                                                                          |
| G6 Go/No-Go   | 0 lỗ hổng Critical/High chưa xử lý (hoặc có exception được ký) · Backup + restore đã thử · Alert hoạt động · Có runbook và rollback plan              |
| G7 Live       | Smoke test production pass · Error rate và uptime ổn định 24h · Bàn giao tài liệu                                                                     |

**Thao tác của PM tại mỗi gate:** *Approve* (sang phase sau) · *Request changes* (kèm feedback, agent làm lại) · *Reject* (huỷ task) · *Pause project*. Nút "Gửi lệnh tiếp tục" chính là Approve Gate.

# 5. Máy trạng thái của Task

![](diagrams/d4_state.png)

Hình 5.1 – Vòng đời của một task

## 5.1 Quy tắc vận hành

| Quy tắc                  | Giá trị mặc định                                                           |
|--------------------------|----------------------------------------------------------------------------|
| Timeout mỗi lần chạy     | 45 phút (P3 implement: 90 phút)                                            |
| Retry tự động khi failed | Tối đa 2 lần, backoff 10 phút, sau đó chuyển sang *blocked*                |
| Số job song song         | Toàn hệ thống 4, mỗi dự án 2 (cấu hình trong Settings)                     |
| Ngân sách token          | Theo dự án và theo task. Hết budget thì dừng và báo PM.                    |
| Phụ thuộc giữa task      | Task chỉ được *queued* khi mọi task nó phụ thuộc đã *approved*             |
| Ưu tiên                  | Rework (changes_requested) trước, rồi task gần deadline, rồi theo priority |
| Khoá phase               | Không sinh task cho phase sau khi Gate hiện tại chưa approve               |

# 6. Mô hình dữ liệu

Sơ đồ quan hệ ở Hình 6.1 (trang kế tiếp). Schema thật: `apps/api/prisma/schema.prisma` (DB-01).

> **Quyết định PM 13/12/2026 (DB-01):** thêm bảng `customer` và bảng nối `task_dependency` (thay mảng `depends_on[]`, có khoá ngoại), `audit_log` chỉ ghi thêm (trigger chặn UPDATE/DELETE). Tổng 15 bảng. ID dạng UUID v7, thời gian `timestamptz`.

## 6.1 Các bảng chính

| Bảng              | Trường quan trọng                                                                                                                                                |
|-------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **customer**      | id, name, contact_email, note, created_at |
| **project**       | id, code, name, customer_id, status (active/paused/done), current_phase, repo_url, coolify_project_uuid, token_budget, tech_stack (json), created_at             |
| **phase**         | id, project_id, code (P0…P7), status, started_at, approved_at                                                                                                    |
| **gate**          | id, phase_id, code (G1…G7), checklist (json), status (open/approved/rejected)                                                                                    |
| **task**          | id, phase_id, title, description, agent_role, skill, status, priority (critical/high/medium/low), input_refs (json), due_date, attempt                                      |
| **task_dependency** | task_id, depends_on_id (PK ghép, không tự phụ thuộc) |
| **agent_run**     | id, task_id, agent_profile_id, skill_version_id, model, git_branch, pr_url, tokens_in, tokens_out, cost_usd, log_uri, summary, started_at, ended_at, exit_status |
| **artifact**      | id, run_id, project_id, type (doc/diagram/mock/report/test), path_or_uri, version, checksum, approved                                                            |
| **review**        | id, task_id / gate_id (đúng một trong hai, CHECK), decision (approve/changes/reject), reviewer, feedback, decided_at                                                                         |
| **comment**       | id, review_id, artifact_id, anchor (dòng/vùng), body                                                                                                             |
| **question**      | id, project_id, text, blocking, status (open/sent/answered), answer, answered_at                                                                                 |
| **agent_profile** | id, role, model, system_prompt, allowed_tools\[\], max_turns, budget                                                                                             |
| **skill_version** | id, skill_name, version, git_sha, changelog                                                                                                                      |
| **deployment**    | id, project_id, env, coolify_deployment_uuid, image_tag, status, triggered_by                                                                                    |
| **audit_log**     | id, actor, action, entity, entity_id, payload, created_at · chỉ ghi thêm                                                                                                        |

> **API-02 (14/12/2026):** thêm 3 bảng xác thực, không nằm trong ERD nghiệp vụ: `pm_user` (email, argon2 hash, TOTP secret mã hoá, khoá tài khoản), `auth_session` (refresh token xoay vòng theo họ phiên), `service_token` (scheduler/runner/reporter, lưu SHA-256). Chi tiết: `docs/runbook/API-02-auth.md`.

> **API-03 (14/12/2026):** thêm bảng `requirement_file` (tài liệu yêu cầu khách gửi: tên, loại, size, object key, sha256, `pending/uploaded`), tách khỏi `artifact` (sản phẩm của agent). Chi tiết: `docs/runbook/API-03-projects.md`.

![](diagrams/d5_erd.png)

Hình 6.1 – Quan hệ giữa các thực thể chính

# 7. Workflows chi tiết

## WF-01 · Tạo dự án & làm rõ yêu cầu (P0)

![](diagrams/d11_intake.png)

Hình 7.1 – Vòng làm rõ yêu cầu

1.  PM mở **Tạo dự án**, nhập thông tin, upload yêu cầu (PDF, DOCX, MD, ảnh) và chọn stack.
2.  Orchestrator tạo repo từ template, Coolify project (3 env) và các phase P0–P7, rồi sinh task `req-clarify`.
3.  Analyst agent phân tích theo khung: mục tiêu, actor, chức năng, dữ liệu, tích hợp, NFR, ràng buộc, rủi ro.
4.  Sinh **ma trận độ đầy đủ** (đủ / thiếu / mơ hồ) và câu hỏi phân loại *blocking* / *non-blocking*.
5.  PM gửi câu hỏi cho khách (xuất Markdown/email) và nhập câu trả lời vào tab Q&A.
6.  Agent cập nhật lại. Lặp cho tới khi không còn câu hỏi blocking thì tạo **Requirement Baseline v1**.
7.  PM duyệt G1.

## WF-03 · Duyệt & gửi lệnh tiếp tục

![](diagrams/d7_review.png)

Hình 7.2 – Luồng review

- Review Inbox gom mọi task *awaiting_review* của tất cả dự án, sắp theo độ ưu tiên và thời gian chờ.
- Màn hình duyệt hiển thị artifact (render Markdown/Mermaid/mock), diff PR, tóm tắt của agent, checklist gate, chi phí.
- Comment có thể gắn vào từng dòng hoặc vùng. Toàn bộ comment được đóng gói thành *feedback* cho lần chạy sau.
- Khi mọi task của phase đã approved, nút **Approve Gate** mở ra. Bấm nút này thì Orchestrator sinh task cho phase kế tiếp.
- Có nút **Run now** để không phải đợi lịch 08:00/13:00.

## WF-02 · Daily run (agent làm việc theo lịch)

![](diagrams/d6_daily.png)

Hình 7.3 – Một lần chạy hằng ngày từ Scheduler tới lúc task chờ duyệt

## WF-04 · Viết tài liệu khởi động (P1)

| Tài liệu             | Nội dung chính                                              | Đường dẫn trong repo                |
|----------------------|-------------------------------------------------------------|-------------------------------------|
| Project Charter      | Mục tiêu, phạm vi, stakeholder, tiêu chí thành công         | `docs/01-kickoff/charter.md`        |
| PRD / SRS            | Chức năng, luồng nghiệp vụ, quy tắc, NFR                    | `docs/01-kickoff/prd.md`            |
| User stories         | Story + acceptance criteria dạng Gherkin, độ ưu tiên MoSCoW | `docs/01-kickoff/stories/*.feature` |
| Kế hoạch             | WBS, milestone, ước lượng, sprint plan                      | `docs/01-kickoff/plan.md`           |
| Risk register & RACI | Rủi ro, xác suất/tác động, biện pháp, owner                 | `docs/01-kickoff/risks.md`          |

## WF-05 · Thiết kế hệ thống & ứng dụng (P2)

Ba agent chạy song song, sau đó có một bước **consistency check** đối chiếu ERD ↔ OpenAPI ↔ mock UI ↔ story.

| Agent          | Output                                                                                                                                                                                         |
|----------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Architect      | C4 L1–L3 (Mermaid), sequence cho luồng chính, ERD, ADR (`docs/adr/NNNN-*.md`), `openapi.yaml`, sơ đồ triển khai trên Coolify (env, DB, domain)                                                 |
| UI/UX Designer | Design tokens (màu, typography, spacing), sitemap, user flow, wireframe, **mock HTML/Tailwind cho toàn bộ màn hình**, kèm ảnh chụp từng màn hình bằng Playwright để PM xem nhanh trong Console |
| Security       | Threat model STRIDE theo data flow, security requirements đưa vào story                                                                                                                        |

Mock UI được deploy thành một **preview app** trên Coolify (static site) để PM và khách click thử trước G3.

## WF-06 · Implement theo TDD (P3)

![](diagrams/d8_tdd.png)

Hình 7.4 – Vòng Red → Green → Refactor rồi tích hợp qua PR

| Quy ước         | Chi tiết                                                                                                           |
|-----------------|--------------------------------------------------------------------------------------------------------------------|
| Lát cắt dọc     | Mỗi PR hoàn thành 1 story end-to-end (DB → API → UI), nhỏ hơn khoảng 400 dòng thay đổi                             |
| Bằng chứng TDD  | Commit test (đỏ) phải đứng trước commit code. CI kiểm tra thứ tự commit với tiền tố `test:` / `feat:`              |
| Phương pháp phụ | BDD cho acceptance (Gherkin → Playwright), contract test cho API (OpenAPI), property-based test cho logic phức tạp |
| Chất lượng      | Lint + typecheck + coverage ≥ 80% + Semgrep nhanh trong CI. Reviewer agent chấm theo checklist.                    |

## WF-07 · Automation test (P4)

| Tầng        | Công cụ                        | Phạm vi                              | Khi chạy           |
|-------------|--------------------------------|--------------------------------------|--------------------|
| Unit        | Vitest / Jest / pytest         | Logic, hàm thuần                     | Mỗi commit         |
| Integration | Supertest, testcontainers-lite | API + DB tạm                         | Mỗi PR             |
| Contract    | Schemathesis / Dredd           | Đúng với `openapi.yaml`              | Mỗi PR             |
| E2E         | Playwright                     | Luồng chính theo acceptance criteria | Staging, hằng ngày |
| Performance | k6                             | Tải theo NFR                         | Trước G5           |
| Smoke       | Playwright tag `@smoke`        | Kiểm tra sống còn                    | Sau mỗi deploy     |

## WF-08 · Kiểm duyệt bảo mật & sẵn sàng vận hành (P5)

![](diagrams/d9_secops.png)

Hình 7.5 – Security & Ops readiness

| Hạng mục    | Tiêu chí đạt                                |
|-------------|---------------------------------------------|
| SAST        | 0 Critical/High                             |
| Dependency  | 0 CVE Critical, High phải có kế hoạch       |
| Secrets     | 0 secret trong repo và lịch sử              |
| DAST        | Không có cảnh báo High từ ZAP baseline      |
| Headers/TLS | HSTS, CSP, cookie Secure/HttpOnly           |
| AuthN/AuthZ | Test phân quyền theo threat model           |
| Ops         | Healthcheck, CPU/RAM limit, log tập trung   |
| Backup      | Backup S3 tự động + đã thử restore          |
| Giám sát    | Uptime Kuma + GlitchTip, alert qua Telegram |
| Runbook     | Khởi động, scale, rollback, xử lý sự cố     |

## WF-09 · Phát hành & rollback (P6)

![](diagrams/d12_release.png)

Hình 7.6 – Release pipeline

1.  PM chọn **Go** tại G6. Release agent tạo tag `vX.Y.Z`, changelog (Conventional Commits) và release note.
2.  Backup database production ngay trước khi deploy.
3.  Orchestrator gọi Coolify API để deploy env production với image đã được scan.
4.  Chạy smoke test. Nếu fail thì tự **rollback** về image trước và báo Telegram ngay.
5.  Theo dõi 24h (uptime, error rate). PM xác nhận G7.

## WF-10 · Báo cáo hằng ngày qua Hermes

![](diagrams/d10_report.png)

Hình 7.7 – Hermes lấy dữ liệu từ Orchestrator, định dạng rồi gửi Telegram

# 8. Thiết kế giao diện PM Console

![](diagrams/d13_sitemap.png)

Hình 8.1 – Sitemap

**Ngôn ngữ thiết kế (PM yêu cầu 16/12/2026):** Console theo phong cách **Liquid Glass** của macOS mới nhất.

- Lớp điều khiển (sidebar, toolbar, tab, nút) là kính trong mờ (`backdrop-filter: blur + saturate`) nổi trên nền.
- Nội dung cần đọc lâu (bảng, artifact, form) nằm trên lớp kính đặc hơn.
- Bo góc lớn và đồng tâm; nút dạng capsule; một màu nhấn xanh hệ thống; font hệ thống (SF Pro, Inter dự phòng).
- Nền đơn sắc cùng tông màu nhấn: các dải xanh nhạt trên nền `#edf2fa`, không pha màu khác (PM 21/12/2026). Màu trạng thái của chip giữ nguyên.
- Chữ trên kính luôn đạt tương phản ≥ 4.5:1.
- Ba cỡ màn hình: desktop (sidebar kính nổi), tablet (thanh icon dọc, màn duyệt chia đôi), phone (thanh tab capsule nổi ở đáy, thanh hành động Duyệt ở đáy).

**Quy trình:** với mọi việc giao diện (UI-xx), Claude làm mock UI trước. PM duyệt mock rồi mới code.

| Màn hình                 | Mục đích & thành phần chính                                                                                                           |
|--------------------------|---------------------------------------------------------------------------------------------------------------------------------------|
| **Dashboard**            | KPI (dự án đang chạy, chờ duyệt, run hôm nay, chi phí), bảng dự án kèm phase và tiến độ, khối Review Inbox rút gọn, lịch chạy hôm nay |
| **Tạo dự án**            | Wizard 5 bước: Thông tin → Yêu cầu → Stack & Coolify → Agent & Budget → Xác nhận                                                      |
| **Chi tiết dự án**       | Stepper P0–P7 với gate, tab: Tổng quan · Yêu cầu & Q&A · Board · Artifacts · Deployments · Security · Chi phí                         |
| **Review Inbox / Duyệt** | Trình xem artifact, comment inline, checklist gate, Approve / Request changes / Reject                                                |
| **Agent Runs**           | Danh sách run, log realtime (SSE), token/chi phí, nút Cancel / Retry                                                                  |
| **Agents & Skills**      | Cấu hình model, tool được phép, budget cho từng agent. Skill và version của nó.                                                       |
| **Schedules**            | Xem và bật/tắt các cron (đồng bộ với Coolify Scheduled Tasks), lịch sử chạy                                                           |

## 8.1–8.5 Mock UI

Xem mock chi tiết (Dashboard, Chi tiết dự án, Màn hình duyệt, Wizard tạo dự án, Agent Runs) ở mục 8 của `Agentic-PM-Studio-Thiet-ke-he-thong.pdf`.

# 9. Danh mục Skills

Mỗi skill là một thư mục `skills/<tên>/` trong repo `agentic-pm-skills`, gồm `SKILL.md` (hướng dẫn), `templates/` (mẫu tài liệu) và `scripts/` (công cụ hỗ trợ). Runner mount repo này vào `.claude/skills/` của workspace, ghim theo git SHA để mỗi lần chạy có thể tái lập.

| Skill               | Agent     | Input                | Output                                         | Definition of Done                            |
|---------------------|-----------|----------------------|------------------------------------------------|-----------------------------------------------|
| `req-clarify`       | Analyst   | File yêu cầu, Q&A    | analysis.md, completeness-matrix, questions.md | Mọi mục trong khung đã được đánh giá          |
| `kickoff-docs`      | BA        | Baseline v1          | charter, PRD, stories (.feature), plan, risks  | Story nào cũng có AC Gherkin                  |
| `system-design`     | Architect | PRD, NFR             | C4, sequence, ERD, ADR, openapi.yaml           | Lint OpenAPI pass, Mermaid render được        |
| `ui-design`         | Designer  | Stories, brand       | tokens, wireframe, mock HTML, screenshot       | Phủ 100% story, chạy được trên preview        |
| `threat-model`      | Security  | Kiến trúc            | STRIDE table, security requirements            | Mọi data flow đã được đánh giá                |
| `tdd-implement`     | Developer | Story, thiết kế      | Code + test + PR                               | CI xanh, coverage ≥ 80%, có commit test trước |
| `code-review`       | Reviewer  | PR diff              | Review comment, điểm chất lượng                | Checklist review đầy đủ                       |
| `test-automation`   | Tester    | AC, staging URL      | Playwright, API test, report                   | AC → test 1:1                                 |
| `perf-test`         | Tester    | NFR                  | Script k6, báo cáo p95/p99                     | So sánh được với NFR                          |
| `security-review`   | Security  | Repo, image, staging | Báo cáo scan tổng hợp, task fix                | Mỗi finding có mức độ và hướng xử lý          |
| `ops-readiness`     | SRE       | Cấu hình Coolify     | Runbook, backup test, alert config             | Restore thử thành công                        |
| `release`           | Release   | Go G6                | Tag, changelog, deploy, smoke                  | Smoke pass hoặc đã rollback                   |
| `ops-monitor`       | SRE       | Uptime, GlitchTip    | Báo cáo sức khoẻ                               | Có đề xuất hành động                          |
| `consistency-check` | Architect | Artifact P2          | Báo cáo lệch ERD ↔ API ↔ UI ↔ story            | 0 lệch blocking                               |

## 9.1 Mẫu SKILL.md

    ---
    name: tdd-implement
    description: Implement một user story theo TDD (Red → Green → Refactor), mở PR.
    version: 2.1.0
    ---
    # Mục tiêu
    Hoàn thành story {{story_id}} end-to-end, mỗi acceptance criterion có ít nhất 1 test.

    # Quy trình bắt buộc
    1. Đọc CLAUDE.md, story (.feature), openapi.yaml, ERD, mock UI liên quan.
    2. Với từng acceptance criterion:
       a. Viết test → chạy → xác nhận FAIL đúng lý do → commit "test: ..."
       b. Viết code tối thiểu → chạy toàn bộ test → PASS → commit "feat: ..."
       c. Refactor, giữ test xanh → commit "refactor: ..."
    3. Chạy lint, typecheck, coverage (≥ 80% code mới).
    4. Mở PR theo templates/pr.md, kèm bảng AC → test.

    # Không được
    - Sửa test để "cho pass" khi không có lý do ghi rõ trong PR.
    - Đụng tới file ngoài phạm vi story, trừ khi ghi chú trong PR.
    - Đọc/ghi secrets, gọi Coolify API.

    # Output cho Orchestrator
    Ghi file .agent/result.json: { "summary", "pr_url", "tests_added", "coverage", "open_questions" }

# 10. Agent Runtime

## 10.1 Cách lắp ráp context cho một lần chạy

| \#  | Lớp             | Nội dung                                                                                |
|-----|-----------------|-----------------------------------------------------------------------------------------|
| 1   | Agent profile   | Vai trò, phong cách, giới hạn công cụ (system prompt)                                   |
| 2   | Skill           | `SKILL.md` + templates của skill được gán cho task                                      |
| 3   | Project context | `CLAUDE.md` của repo (stack, quy ước, lệnh test), baseline yêu cầu, artifact đã approve |
| 4   | Task            | Mô tả, input_refs, acceptance criteria, deadline                                        |
| 5   | Feedback        | Comment của PM ở lần review trước (nếu là rework) + artifact cũ                         |

## 10.2 Lệnh chạy (trong container runner)

    # runner/src/execute.ts gọi Claude Code ở chế độ headless
    claude -p "$(cat .agent/prompt.md)" \
      --output-format stream-json \
      --max-turns 80 \
      --allowedTools "Read,Write,Edit,Bash(npm test:*),Bash(npm run lint),Bash(git:*)" \
      --model "$AGENT_MODEL"
    # stream-json → đẩy từng dòng log lên Redis pub/sub → Console hiển thị realtime (SSE)

Có thể thay CLI bằng **Claude Agent SDK** (TypeScript/Python) để kiểm soát tool, hook và quyền chặt hơn. Kiến trúc Runner không đổi.

## 10.3 Cấu trúc repo của mỗi dự án

    project-x/
    ├── CLAUDE.md                  # quy ước dự án cho agent
    ├── docs/
    │   ├── 00-requirements/       # analysis, questions, baseline
    │   ├── 01-kickoff/            # charter, prd, stories/*.feature, plan, risks
    │   ├── 02-design/             # c4/*.mmd, erd.mmd, sequence/*.mmd, openapi.yaml
    │   ├── adr/                   # NNNN-*.md
    │   ├── 05-security/           # threat-model, scan reports
    │   └── 06-ops/                # runbook, rollback
    ├── design/mockups/            # HTML/Tailwind + screenshots
    ├── apps/web  apps/api
    ├── tests/unit  tests/e2e  tests/perf
    ├── Dockerfile  docker-compose.yml
    └── .gitea/workflows/ci.yml

# 11. Lịch chạy hằng ngày

| Giờ          | Job             | Mô tả                                                                    | Cấu hình                                                                              |
|--------------|-----------------|--------------------------------------------------------------------------|---------------------------------------------------------------------------------------|
| 08:00        | `daily-run`     | Chọn và giao các task queued/approved cho agent                          | Coolify Scheduled Task trên *orchestrator-api*: `0 8 * * *` → `node cli.js daily-run` |
| 13:00        | `rework-run`    | Chạy lại task *changes_requested* mà PM đã duyệt buổi sáng               | `0 13 * * *`                                                                          |
| \*/15 phút   | `watchdog`      | Phát hiện run treo hoặc runner mất heartbeat, retry hoặc đánh dấu failed | `*/15 * * * *`                                                                        |
| 18:00        | `daily-report`  | Hermes gửi báo cáo Telegram                                              | Hermes cron `0 18 * * *`                                                              |
| 02:00        | `nightly-scan`  | Scan SCA mọi dự án đang chạy, E2E trên staging                           | `0 2 * * *`                                                                           |
| 02:30        | backup          | Backup Postgres → S3                                                     | Coolify Database backup                                                               |
| Thứ 2, 08:30 | `weekly-review` | Báo cáo tuần: velocity, chi phí, rủi ro                                  | Hermes cron `30 8 * * 1`                                                              |

Ngoài lịch, PM luôn có nút **Run now** trên từng task, từng dự án hoặc toàn hệ thống. Lệnh này gọi cùng endpoint `POST /jobs/run`.

# 12. Báo cáo Telegram qua Hermes

Hermes · PM Bot

**📊 Báo cáo tiến độ · 01/12/2026**  
  
**🟢 CRM-ACME** · P3 Implement · 58%  
✅ Xong: US-03, US-04 (chờ duyệt PR)  
🔄 Đang chạy: US-05 Pipeline deal  
⏳ Chờ bạn: 3 PR  
  
**🟡 BOOKING-SPA** · P2 Thiết kế · 35%  
⏳ Chờ bạn: **Gate G3** (4 artifact)  
⚠️ 1 rủi ro High trong threat model  
  
**🔴 HRM-FPT** · P5 Bảo mật · 82%  
⛔ 2 CVE High (jsonwebtoken, axios). Đã tạo task fix.  
  
**⚪ LANDING-KOI** · P0 · đợi khách trả lời 5 câu hỏi  
  
💰 Hôm nay: \$12.4 · Tháng: \$186 / \$400  
🤖 23 run · 2 failed (đã retry)

18:00 ✓✓

📥 Mở Review Inbox📈 Dashboard

### Tạo cron trên Hermes

    hermes cron create "0 18 * * *" \
     "Bạn nhận JSON tiến độ dự án từ script.
      Viết báo cáo tiếng Việt, ngắn gọn,
      mỗi dự án: phase, %, xong hôm nay,
      việc CHỜ DUYỆT, blocker, chi phí.
      Sắp xếp: đỏ → vàng → xanh.
      Cuối cùng: link Review Inbox." \
     --script ~/.hermes/scripts/fetch_report.py \
     --name "Báo cáo dự án hằng ngày" \
     --deliver telegram

### fetch_report.py

    import os, json, urllib.request
    req = urllib.request.Request(
      os.environ["PM_API"] + "/reports/daily",
      headers={"Authorization":
        "Bearer " + os.environ["PM_REPORT_TOKEN"]})
    print(urllib.request.urlopen(req).read().decode())

Telegram chỉ dùng để **thông báo**. Mọi phê duyệt làm trên PM Console (có 2FA), tránh trường hợp lệnh giả mạo từ chat. Token của Hermes chỉ có quyền đọc `/reports/*`.

# 13. API của Orchestrator

| Method | Endpoint                              | Mô tả                                    | Quyền                |
|--------|---------------------------------------|------------------------------------------|----------------------|
| POST   | `/projects`                           | Tạo dự án (repo, Coolify project, phase) | PM                   |
| GET    | `/projects/:id`                       | Chi tiết, phase, gate, tiến độ           | PM                   |
| POST   | `/projects/:id/requirements`          | Upload tài liệu yêu cầu                  | PM                   |
| POST   | `/projects/:id/questions/:qid/answer` | Nhập câu trả lời của khách               | PM                   |
| GET    | `/reviews?status=pending`             | Review Inbox                             | PM                   |
| POST   | `/tasks/:id/approve`                  | Duyệt task                               | PM                   |
| POST   | `/tasks/:id/request-changes`          | Trả về kèm feedback                      | PM                   |
| POST   | `/tasks/:id/reject`                   | Huỷ task                                 | PM                   |
| POST   | `/gates/:id/approve`                  | Approve gate, sinh task phase kế         | PM                   |
| POST   | `/jobs/daily-run` · `/jobs/run`       | Kích hoạt chạy theo lịch / ngay          | Scheduler, PM        |
| POST   | `/runs/:id/events`                    | Runner đẩy log/tiến trình                | Runner               |
| POST   | `/runs/:id/complete`                  | Runner báo kết quả + artifact            | Runner               |
| GET    | `/runs/:id/stream`                    | SSE log realtime                         | PM                   |
| POST   | `/deployments`                        | Deploy env qua Coolify API (prod cần G6) | Release, PM          |
| GET    | `/reports/daily` · `/reports/weekly`  | Dữ liệu báo cáo                          | Reporter (read-only) |
| POST   | `/webhooks/git` · `/webhooks/coolify` | Nhận sự kiện PR/CI/deploy                | Ký HMAC              |

## 13.1 Ví dụ JSON của /reports/daily

    {
      "date": "2026-12-01",
      "totals": { "active_projects": 4, "pending_reviews": 7, "runs": 23, "failed_runs": 2,
                  "cost_today_usd": 12.4, "cost_month_usd": 186, "budget_month_usd": 400 },
      "projects": [
        { "code": "CRM-ACME", "health": "green", "phase": "P3", "progress": 58,
          "done_today": ["US-03", "US-04"], "running": ["US-05"],
          "pending_review": [{ "type": "PR", "ref": "#42", "url": "https://pm.domain/reviews/981" }],
          "blockers": [], "cost_today_usd": 4.1 }
      ],
      "console_url": "https://pm.domain/reviews"
    }

# 14. Bảo mật của chính hệ thống

| Rủi ro                             | Biện pháp                                                                                                                                                                                                |
|------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Agent phá hoại hạ tầng             | Runner chạy chung VPS nhưng bị cô lập (ADR-001): network riêng, giới hạn CPU/RAM, container không có quyền root, **không mount Docker socket** (integration test dùng service tạm trong compose). Mạng egress chỉ cho phép Claude API, Git, registry npm/pip. |
| Prompt injection từ tài liệu khách | Tài liệu khách được coi là dữ liệu, không phải lệnh. Agent không có tool deploy/secrets. Output luôn qua PM duyệt.                                                                                       |
| Lộ secrets                         | Secrets nằm trong Coolify env, không vào prompt hay repo. Gitleaks chạy trong CI. Token Git riêng từng dự án, giới hạn repo đó.                                                                          |
| Tự ý deploy production             | Chỉ Orchestrator giữ `COOLIFY_API_TOKEN`. Deploy prod bắt buộc G6 approved, ghi audit.                                                                                                                   |
| Truy cập trái phép Console         | Đăng nhập + TOTP 2FA, có thể đặt sau Cloudflare Access/Tailscale. Session ngắn hạn.                                                                                                                      |
| Lệnh giả qua Telegram              | Telegram chỉ nhận thông báo. Hermes token read-only. Bot giới hạn chat ID của PM.                                                                                                                        |
| Chi phí vượt kiểm soát             | Budget theo task/dự án/tháng, cảnh báo ở 80% và dừng ở 100%.                                                                                                                                             |
| Mất dữ liệu                        | Backup Postgres + MinIO lên S3 off-site, thử restore hằng tháng.                                                                                                                                         |
| Không truy vết được                | Audit log bất biến cho mọi quyết định của PM và mọi lần chạy agent (prompt, skill SHA, model).                                                                                                           |

# 15. Lộ trình triển khai & KPI

| Giai đoạn | Thời gian | Phạm vi                                                                                                                 | Kết quả nghiệm thu                     |
|-----------|-----------|-------------------------------------------------------------------------------------------------------------------------|----------------------------------------|
| **MVP-1** | 2 tuần    | Orchestrator, Console (Dashboard, Dự án, Review), Runner 1 replica, skill P0–P1, Coolify Scheduled Task, báo cáo Hermes | Từ 1 yêu cầu thật ra được PRD đã duyệt |
| **MVP-2** | 2 tuần    | P2 thiết kế (C4, ERD, OpenAPI, mock UI preview), consistency-check, Artifact viewer                                     | Mock UI click được trên Coolify        |
| **MVP-3** | 3 tuần    | P3–P4: TDD, code-review, CI Gitea Actions, preview deployment, Playwright                                               | 3 story merge qua TDD, E2E xanh        |
| **MVP-4** | 2 tuần    | P5–P6: security pipeline, ops-readiness, release + rollback tự động                                                   | 1 dự án lên production an toàn         |

## 15.1 KPI theo dõi

| KPI                      | Ý nghĩa                                  | Mục tiêu               |
|--------------------------|------------------------------------------|------------------------|
| First-pass approval rate | % task được approve ngay lần đầu         | ≥ 60%                  |
| Thời gian chờ duyệt      | Từ awaiting_review tới quyết định        | \< 12 giờ              |
| Chi phí / story          | Token cost trung bình cho mỗi story done | Theo dõi xu hướng giảm |
| Lỗ hổng lọt qua G6       | Critical/High phát hiện sau phát hành    | 0                      |
| Change failure rate      | % release phải rollback                  | \< 10%                 |

# Phụ lục A · Các quyết định còn mở

| \#  | Câu hỏi              | Phương án                                           | Đề xuất                                                                                                      |
|-----|----------------------|-----------------------------------------------------|--------------------------------------------------------------------------------------------------------------|
| 1   | Git provider         | Gitea tự host · GitHub                              | GitHub nếu muốn dùng Preview Deployments của Coolify qua GitHub App. Gitea nếu cần dữ liệu nội bộ hoàn toàn. |
| 2   | Runner engine        | Claude Code CLI headless · Claude Agent SDK         | CLI cho MVP, chuyển SDK khi cần hook/quyền chi tiết                                                          |
| 3   | Server B             | VPS riêng · dùng chung Server A                     | **Đã quyết (02/12/2026): dùng chung 1 VPS**, xem ADR-001. Nâng VPS lên ≥ 4 vCPU / 16 GB RAM trước RUN-05.    |
| 4   | Workflow engine      | State machine tự viết + BullMQ · Temporal           | Tự viết cho MVP. Temporal khi workflow phức tạp hơn.                                                         |
| 5   | Câu hỏi cho khách    | PM gửi thủ công · cổng khách hàng trả lời trực tiếp | Thủ công ở MVP, client portal ở V1.1                                                                         |
| 6   | Model cho từng agent | Theo bảng 1.3                                       | Đo first-pass rate và chi phí rồi điều chỉnh                                                                 |
