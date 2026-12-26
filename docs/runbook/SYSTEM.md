# Runbook hệ thống v1 (DOC-01)

Trang gốc để **dựng lại toàn bộ hệ thống từ đầu** và **vận hành hằng ngày**. Chi tiết từng bước nằm ở runbook của việc tương ứng (`docs/runbook/<ID>-*.md`), trang này chỉ thứ tự và chỗ cần xem. Biến môi trường: bảng ở `README.md`.

Quy ước: `<domain>` là tên miền của anh (repo public, không ghi tên miền, IP hay UUID thật). Lệnh có `sudo` chạy trên VPS qua SSH. Script `infra/coolify/*.sh` chạy ở máy có `COOLIFY_URL` và token Coolify (xem đầu mỗi script).

## Thành phần

| Thành phần | Chạy ở | Tên |
| --- | --- | --- |
| Coolify | VPS | Bảng điều khiển, reverse proxy (Traefik), TLS |
| PostgreSQL 16, Redis 7 | Coolify (project `agentic-pm`) | DB `agentic_pm`, `agentic_pm_preview` |
| Garage (S3) | Coolify | Bucket file yêu cầu và artifact (ADR-002) |
| pm-api | Coolify, build từ `main` | `https://api-pm.<domain>` |
| pm-console | Coolify, build từ `main` | `https://pm.<domain>` |
| pm-hermes | Coolify | Bot Telegram, báo cáo 18:00 |
| runner | VPS, **ngoài Coolify** (ADR-004) | systemd `agentic-pm-runner`, container `agentic-pm-runner-runner-1`, `-gateway-1`, `-egress-1` |
| GitHub | github.com | Org dự án, GitHub App, repo `agentic-pm`, `agentic-pm-skills`, repo mẫu |

## Dựng lại từ đầu

Làm đúng thứ tự: bước sau cần kết quả của bước trước. Cột "Kiểm" là dấu hiệu bước đó xong.

| # | Việc | Runbook / script | Kiểm |
| --- | --- | --- | --- |
| 1 | Harden VPS: user, SSH key, firewall, cập nhật tự động | `INF-01-harden-vps.md`, `infra/vps/` | SSH bằng key, chỉ mở 22/80/443 |
| 2 | Cài Coolify, tạo project `agentic-pm`, Postgres, Redis | `INF-04-coolify-project.md`, `infra/coolify/inf-04-provision.sh` | `infra/coolify/inf-04-verify.sh` PASS |
| 3 | GitHub: org, repo, branch protection, secrets CI | `docs/ops/INF-02-github-checklist.md` | CI chạy trên PR |
| 4 | GitHub App (quyền, private key, cài vào org) | `GH-02-github-app.md` | App cài ở org, có App ID + key |
| 5 | Nối Coolify ↔ GitHub, tạo app pm-api, pm-console, preview theo PR | `GH-01-coolify-github.md`, `infra/coolify/gh-01-apps.sh` | Push `main` → Coolify deploy |
| 6 | DB cho API (production + preview) | `DB-01-database.md`, `infra/coolify/db-01-api-db.sh`, `infra/coolify/preview-env.sh` | Migration chạy khi deploy (`db:deploy`) |
| 7 | Biến môi trường và secret của API | `API-01-api.md` (`infra/coolify/api-01-env.sh`), `API-02-auth.md` (`infra/coolify/api-02-secrets.sh`) | `GET /health` trả `ok` và đúng `commit` |
| 8 | Garage (S3), domain `s3-pm`, CORS | `API-03-projects.md`, `infra/coolify/api-03-storage.sh` | Upload file yêu cầu trên Console được |
| 9 | Console | `UI-01-console.md` (`API_PUBLIC_URL`) | Mở `https://pm.<domain>` |
| 10 | Tài khoản PM | `API-02-auth.md`: `node dist/auth/pm-setup-cli.js` trong terminal của pm-api | Đăng nhập Console + 2FA |
| 11 | Repo mẫu, repo skills, GitHub App vào được repo skills | `GH-03-repo-bootstrap.md`, `SKL-01-skills.md` | Tạo dự án mới ra repo có CODEOWNERS |
| 12 | Service token: `runner` (runner), `reporter` (hermes). Lịch chạy dùng CLI trong pm-api, không cần token | `API-02-auth.md` (`POST /auth/service-tokens`, token chỉ hiện một lần) | Token lưu vào nơi dùng, không lưu ở chỗ khác |
| 13 | Runner: `runner.env`, cài stack | `RUN-05-sandbox.md`, `RUN-02-runner.md`, `RUN-03-claude.md` | `runnerctl.sh install` kết thúc bằng verify PASS |
| 14 | Lịch chạy (daily-run, rework-run, watchdog, nightly-scan) | `SCH-01-scheduler.md`, `infra/coolify/sch-01-schedules.sh` | Dashboard "Lịch hôm nay" có 4 job |
| 15 | Báo cáo Telegram | `REP-01-telegram.md`, `infra/coolify/rep-01-hermes.sh` | Gửi thử theo `REP-01` bước 2, Telegram nhận "📊 Báo cáo tiến độ" |
| 16 | Chạy thử một dự án | `docs/pilot/QA-02-checklist.md` | Task P0 chạy, có câu hỏi trên Console |

Dựng lại khi VPS chết: bước 1–2 trên máy mới, khôi phục dữ liệu Postgres và Garage (nếu có bản sao), rồi bước 5–15 (secret lấy lại từ Coolify Shared Variables / GitHub Secrets; secret runner phải tạo lại token mới). Sao lưu và diễn tập khôi phục thuộc OPS-01/OPS-02 (M4), chưa có quy trình tự động.

## Vận hành hằng ngày

| Giờ (VN) | Việc tự chạy | PM xem ở |
| --- | --- | --- |
| 08:00 | `daily-run`: giao task đang chờ | Dashboard "Lịch hôm nay" |
| 13:00 | `rework-run`: chạy lại task "Cần sửa" | Dashboard |
| 15 phút/lần | `watchdog`: đóng run treo, giao lại task runner chưa nhận | Dashboard, trang Runs |
| 18:00 | Báo cáo Telegram | Telegram |
| 02:00 | `nightly-scan` (hiện ghi `skipped`) | |

Không muốn chờ lịch: Dashboard → **Run now** (= `daily-run`, cũng chạy lại task "Cần sửa").

## Restart

| Thành phần | Cách | Ghi chú |
| --- | --- | --- |
| pm-api, pm-console, pm-hermes | Coolify → app → **Restart** (giữ image) hoặc **Redeploy** (build lại) | pm-api khởi động lại mất khoảng 30 giây; Console báo lỗi tạm thời, tải lại trang là được |
| runner (chỉ worker) | `sudo docker restart agentic-pm-runner-runner-1` | Job đang chạy bị cắt: watchdog đóng run và giao lại |
| runner (cả stack) | `sudo systemctl restart agentic-pm-runner` | Gateway và egress cũng khởi động lại |
| runner, bản mới | `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update` | Lấy `main`, build, verify. Verify FAIL thì stack dừng |
| Postgres, Redis | Coolify → resource → Restart | Redis restart: job trong hàng đợi giữ nguyên (AOF), runner tự kết nối lại; nếu runner không nhận job thì restart runner |

Xem trạng thái và log runner:

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh status
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh logs 200 runner
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh logs 100 gateway
```

Log pm-api: Coolify → pm-api → Logs (JSON pino; lọc `"res"` để xem request).

## Scale runner

Hiện tại **1 runner, 1 job một lúc** (RUN-05): VPS dùng chung (≥ 4 vCPU / 16 GB), runner giới hạn 2 CPU / 4 GB và một Postgres/Redis test riêng. `RUNNER_CONCURRENCY` được cố định `'1'` trong `infra/runner/docker-compose.yml`, nên sửa `runner.env` không có tác dụng.

| Muốn | Làm |
| --- | --- |
| Nhiều task cùng lúc hơn | PR sửa `RUNNER_CONCURRENCY` và giới hạn CPU/RAM trong `infra/runner/docker-compose.yml` (tối đa 8), kiểm VPS đủ tài nguyên, rồi `runnerctl.sh update`. Phía API, `QUEUE_GLOBAL_CONCURRENCY` (mặc định 4) và `QUEUE_PROJECT_CONCURRENCY` (2) là trần |
| Thêm máy runner | Chưa hỗ trợ trong v1 (ADR-001: một VPS). Cần gateway riêng tới API/Redis và token `runner` riêng cho từng máy |
| Bớt tải | Coolify → pm-api → đặt `QUEUE_GLOBAL_CONCURRENCY` nhỏ hơn → Redeploy |

## Xử lý job treo

Đi từ trên xuống, dừng ở dòng khớp triệu chứng.

| Triệu chứng | Nguyên nhân hay gặp | Xử lý |
| --- | --- | --- |
| Bấm Run now, task sang "Đã giao" nhưng trang Runs không có run mới sau 2 phút; log runner trống; log gateway có dòng Redis kết thúc `cD` | **Runner treo âm thầm**: gateway cắt kết nối Redis không hoạt động (2 giờ), worker BullMQ không tự nối lại (Pilot 1, sự cố 1) | `sudo docker restart agentic-pm-runner-runner-1`. Job đã giao được nhận trong vòng 1 phút. Nếu không: watchdog giao lại sau 30 phút, hoặc bấm Run now |
| Task "Đang chạy" mãi, log run đứng yên | Claude treo hoặc runner chết giữa run | Chờ watchdog (run mở quá timeout 45 phút, P3 90 phút, + 10 phút không log → `timeout`). Muốn dừng ngay: trang Runs → **Huỷ** (task bị chặn, bấm **Chạy lại** khi muốn chạy tiếp) |
| Task "Đang chạy" nhưng không có run mở | Runner chết trước khi mở run | Watchdog đổi sang `failed` sau 10 phút, rồi retry theo luật RUN-01 |
| Run lỗi ngay khi mở, log runner có lỗi parse ngữ cảnh run | Runner cũ hơn API (đổi schema ngữ cảnh run, vd. SKL-04) | `runnerctl.sh update`, rồi bấm **Chạy lại** trên trang Runs |
| Run lỗi `fetch failed` khi tải file yêu cầu | Egress không cho phép host S3, hoặc `S3_PUBLIC_ENDPOINT` sai | `RUN-05-sandbox.md` (allowlist egress), kiểm biến S3 của pm-api |
| Task "Cần sửa" không chạy lại | Chưa tới 13:00 | Bấm Run now |
| Task duyệt nhầm (đã `approved`) | Trạng thái cuối, không quay lại | Gate của phase → **Yêu cầu làm lại…**, chọn task, ghi nhận xét → Run now |
| Job `daily-run` báo `skipped` "Lần chạy trước của job này đang chạy" | Lần chạy trước chưa xong hoặc container chết giữa chừng | Lần chạy dở quá 1 giờ tự đóng `failed` ở lần sau. Chờ rồi chạy lại |
| Hết ngân sách / đĩa đầy | `MONTHLY_BUDGET_USD`; `DISK_REFUSE_PCT` (90%) | Dashboard hiện chi phí. Đĩa: `docker system prune` trên VPS (không xoá volume), xoá workspace cũ trong `/workspaces` |

Xem hàng đợi: `GET /jobs/executions` (lịch sử job), trang Runs (run và log). Redis/BullMQ: không sửa tay key trong Redis; watchdog đã gỡ job mồ côi.

## Sự cố bảo mật

| Sự cố | Làm ngay |
| --- | --- |
| Lộ service token | `DELETE /auth/service-tokens/:id`, tạo token mới, cập nhật nơi dùng (runner: `/etc/agentic-pm/runner.env` rồi restart stack) |
| Lộ `JWT_SECRET` | Đổi ở Coolify Shared Variables, Redeploy pm-api: mọi phiên đăng nhập hết hạn |
| Lộ `AUTH_ENCRYPTION_KEY` | Đổi, Redeploy, chạy lại `pm-setup` (2FA cũ hết hiệu lực) |
| Lộ private key GitHub App | GitHub → App → tạo key mới, xoá key cũ, cập nhật `GITHUB_APP_PRIVATE_KEY_B64`, Redeploy |
| Lộ token Claude | Thu hồi ở tài khoản Claude, cập nhật `runner.env`, restart stack |
