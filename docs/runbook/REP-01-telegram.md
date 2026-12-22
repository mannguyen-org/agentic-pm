# REP-01 · Báo cáo hằng ngày qua Hermes → Telegram

18:00 giờ VN, Hermes chạy `fetch_report.py` (cron `--no-agent`): script đọc `GET /reports/daily` bằng token reporter (chỉ đọc), in trường `text`, Hermes gửi **nguyên văn** tới Telegram của PM. Không gọi LLM nên định dạng luôn giống mẫu §12 của thiết kế và không cần key LLM.

Telegram chỉ để **nhận thông báo**. Mọi phê duyệt làm trên PM Console (có 2FA).

## Luồng

| Bước | Ở đâu | Ghi chú |
|---|---|---|
| Dựng số liệu | `GET /reports/daily` (pm-api) | JSON §13.1 (snake_case) + `text`. Role `reporter` hoặc `pm`. Mỗi lần đọc ghi audit `report.read` |
| Màu dự án | `projectHealth` (shared) | 🔴 task bị chặn / lỗi hết lượt / dùng ≥ 90% ngân sách token · 🟡 chờ gate hoặc chờ duyệt · 🟢 còn lại · ⚪ tạm dừng hoặc chỉ đợi khách. Sắp xếp 🔴 → 🟡 → 🟢 → ⚪ |
| Soạn tin | `buildDailyReport` (shared) | ≤ 3900 ký tự; danh sách dài rút gọn "+N"; quá dài thì "… và N dự án khác" |
| Gửi | Hermes cron `pm-daily-report` | `infra/hermes/fetch_report.py`; lỗi thì thoát 1, Hermes báo lỗi thay cho báo cáo |

Biến của pm-api: `CONSOLE_URL` (link trong tin, mặc định origin CORS đầu tiên), `MONTHLY_BUDGET_USD` (không đặt thì tin không có "/ $ngân sách").

## Cài đặt (PM làm tay, một lần)

### 1. Bot Telegram
1. Telegram → **@BotFather** → `/newbot` → đặt tên (vd. `Agentic PM Bot`) và username kết thúc bằng `bot`. Giữ **bot token**.
2. `/setjoingroups` → chọn bot → **Disable** (bot không vào nhóm được).
3. Mở chat với bot vừa tạo, bấm **Start**.
4. Lấy **chat ID** của anh: nhắn **@userinfobot** → nó trả `Id: 123456789`. Chat riêng với bot thì chat ID = user ID này.

### 2. Coolify Shared Variables (environment production của project agentic-pm)
| Tên | Giá trị |
|---|---|
| `TELEGRAM_BOT_TOKEN` | bot token ở bước 1 |
| `TELEGRAM_ALLOWED_USERS` | chat ID của anh (chỉ anh nói chuyện được với bot) |
| `TELEGRAM_HOME_CHANNEL` | chat ID của anh (nơi cron gửi báo cáo) |
| `PM_REPORT_TOKEN` | Service token role **reporter**: `POST /auth/service-tokens` `{"name":"hermes","role":"reporter"}` bằng tài khoản PM (đăng nhập `POST /auth/login` lấy `accessToken`). Token chỉ hiện một lần |
| `MONTHLY_BUDGET_USD` | (tuỳ chọn) ngân sách agent mỗi tháng, vd. `400` |

App chỉ giữ tham chiếu `{{environment.KEY}}`, không chép giá trị: đổi token ở Shared Variables rồi redeploy là xong.

### 3–4. Tạo app `pm-hermes` + biến môi trường (script)
```bash
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=<token> ./infra/coolify/rep-01-hermes.sh plan
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=<token> ./infra/coolify/rep-01-hermes.sh apply
```
| Script làm | Chi tiết |
|---|---|
| Tạo app (nếu chưa có) | Public repo `NousResearch/hermes-agent`, build pack Dockerfile, ghim commit `HERMES_SHA` (mặc định `c8a7fdd…`, bản đã đọc tài liệu 23/12; nâng cấp thì đổi SHA, đọc changelog trước). Không domain, tắt preview, tắt auto deploy, tắt healthcheck HTTP. **Không deploy** |
| Lệnh chạy | Custom Docker Options `--entrypoint '/opt/hermes/docker/entrypoint-dispatch.sh gateway run'` (image gốc không tham số sẽ mở TUI; compose gốc chạy `gateway run`) |
| Storage | Volume `pm-hermes-data` → `/opt/data`; file mount `/opt/data/scripts/fetch_report.py`, `/opt/data/scripts/register-cron.sh` (nội dung lấy từ `infra/hermes/`, sửa file rồi chạy lại apply để cập nhật) |
| Biến pm-hermes | 4 biến ở bước 2 (tham chiếu, chỉ runtime), `PM_API=https://api-pm.<domain>`; post-deployment `bash /opt/data/scripts/register-cron.sh` |
| Biến pm-api | `CONSOLE_URL=https://pm.<domain>`, `MONTHLY_BUDGET_USD` (nếu có). Redeploy pm-api để nhận |

### 5. Deploy pm-hermes và kiểm tra
1. Deploy. Log post-deployment phải có `đã ghi secrets/pm-report.env` và `đã tạo cron pm-daily-report` (lần sau: `đã có, giữ nguyên`).
   - Báo `không có cờ --no-agent …`: bản Hermes khác tài liệu. Dừng lại, báo Claude (không tự sửa cron bằng tay).
2. Gửi thử ngay (sau khi pm-api đã có `/reports/daily`): Coolify → pm-hermes → **Terminal** → `s6-setuidgid hermes hermes cron run pm-daily-report` (chạy bằng user hermes như gateway, tránh tạo file của root trong `/opt/data`). Telegram phải nhận tin "📊 Báo cáo tiến độ · dd/mm/yyyy …".
3. 18:00 hôm đó nhận tin tự động → DoD đạt.

## Sự cố thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Telegram nhận "error" thay cho báo cáo | `fetch_report.py` thoát 1. Xem log cron của Hermes (`hermes cron runs pm-daily-report`): `HTTP 401/403` → token sai hoặc không phải role reporter; `HTTP 5xx`/không kết nối → pm-api lỗi |
| `fetch_report: … trả HTTP 403` | Chạy `curl -A 'Python-urllib/3' https://api-pm.<domain>/reports/daily`: trả `error code: 1010` là Cloudflare chặn User-Agent (script đã gửi UA `agentic-pm-hermes/…` từ 23/12). Trả JSON 403 thì token không phải role reporter |
| Không nhận gì lúc 18:00 | `hermes cron list` có `pm-daily-report`? Container pm-hermes đang chạy `gateway run`? Múi giờ cron (`--timezone`) |
| Người lạ nhắn bot | Bị từ chối (chỉ `TELEGRAM_ALLOWED_USERS`). Không duyệt mã pairing của người lạ |
| Đổi giờ gửi | Đặt `REPORT_CRON` trên pm-hermes, xoá cron cũ (`hermes cron remove pm-daily-report`), redeploy |
| Lộ token reporter | `DELETE /auth/service-tokens/:id`, tạo token mới, cập nhật shared var, chạy lại bước 4 + redeploy pm-hermes |
