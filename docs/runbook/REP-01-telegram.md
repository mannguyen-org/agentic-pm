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

### 2. Coolify Shared Variables (project agentic-pm)
| Tên | Giá trị |
|---|---|
| `TELEGRAM_BOT_TOKEN` | bot token ở bước 1 |
| `TELEGRAM_ALLOWED_USERS` | chat ID của anh (chỉ anh nói chuyện được với bot) |
| `TELEGRAM_HOME_CHANNEL` | chat ID của anh (nơi cron gửi báo cáo) |
| `PM_REPORT_TOKEN` | Service token role **reporter**: `POST /auth/service-tokens` `{"name":"hermes","role":"reporter"}` bằng tài khoản PM (Swagger hoặc curl). Token chỉ hiện một lần |
| `MONTHLY_BUDGET_USD` | (tuỳ chọn) ngân sách agent mỗi tháng, vd. `400` |

### 3. Tạo app `pm-hermes` trên Coolify
1. Project agentic-pm → production → **+ New** → **Public Repository**: `https://github.com/NousResearch/hermes-agent`.
2. Branch `main`, Build Pack **Dockerfile**. Configuration → Git → **Commit SHA**: `c8a7fdd9ebfea1b02716675eb8968e48900bef53` (bản đã đọc tài liệu 23/12; nâng cấp thì đổi SHA, đọc changelog trước).
3. Tên `pm-hermes`. **Không** gán domain, **tắt** Preview Deployments. Ports Exposes để `80` (không dùng; Hermes không mở cổng ra ngoài).
4. **Start command / Custom Docker Options**: lệnh chạy là `gateway run` (như `docker-compose.yml` gốc). Nếu Coolify không cho đổi CMD: Configuration → General → Start Command `gateway run`.
5. Persistent Storage:
   - **Volume** `pm-hermes-data` → `/opt/data` (state của Hermes: cron, cấu hình, secrets).
   - **File mount** `/opt/data/scripts/fetch_report.py` → dán nội dung `infra/hermes/fetch_report.py`.
   - **File mount** `/opt/data/scripts/register-cron.sh` → dán nội dung `infra/hermes/register-cron.sh`.
6. Chưa deploy.

### 4. Biến môi trường + post-deployment (script)
```bash
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=<token> ./infra/coolify/rep-01-hermes.sh plan
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> COOLIFY_TOKEN=<token> ./infra/coolify/rep-01-hermes.sh apply
```
Script chép 4 biến ở bước 2 vào pm-hermes, đặt `PM_API=https://api-pm.<domain>`, đặt Post-deployment command `bash /opt/data/scripts/register-cron.sh`, và đặt `CONSOLE_URL` (+ `MONTHLY_BUDGET_USD`) cho pm-api. Redeploy pm-api để nhận biến.

### 5. Deploy pm-hermes và kiểm tra
1. Deploy. Log post-deployment phải có `đã ghi secrets/pm-report.env` và `đã tạo cron pm-daily-report` (lần sau: `đã có, giữ nguyên`).
   - Báo `không có cờ --no-agent …`: bản Hermes khác tài liệu. Dừng lại, báo Claude (không tự sửa cron bằng tay).
2. Gửi thử ngay: Coolify → pm-hermes → **Terminal** → `hermes cron run pm-daily-report`. Telegram phải nhận tin "📊 Báo cáo tiến độ · dd/mm/yyyy …".
3. 18:00 hôm đó nhận tin tự động → DoD đạt.

## Sự cố thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Telegram nhận "error" thay cho báo cáo | `fetch_report.py` thoát 1. Xem log cron của Hermes (`hermes cron runs pm-daily-report`): `HTTP 401/403` → token sai hoặc không phải role reporter; `HTTP 5xx`/không kết nối → pm-api lỗi |
| Không nhận gì lúc 18:00 | `hermes cron list` có `pm-daily-report`? Container pm-hermes đang chạy `gateway run`? Múi giờ cron (`--timezone`) |
| Người lạ nhắn bot | Bị từ chối (chỉ `TELEGRAM_ALLOWED_USERS`). Không duyệt mã pairing của người lạ |
| Đổi giờ gửi | Đặt `REPORT_CRON` trên pm-hermes, xoá cron cũ (`hermes cron remove pm-daily-report`), redeploy |
| Lộ token reporter | `DELETE /auth/service-tokens/:id`, tạo token mới, cập nhật shared var, chạy lại bước 4 + redeploy pm-hermes |
