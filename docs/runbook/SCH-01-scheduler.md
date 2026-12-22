# SCH-01 · Scheduler (lịch chạy job)

Bốn job chạy theo lịch bằng **Coolify Scheduled Tasks**, ngay trong container `pm-api`:

```bash
node dist/cli.js <job>     # daily-run | rework-run | watchdog | nightly-scan
```

CLI dựng Nest application context, dùng DB và Redis của chính container, không cần token. Mã thoát: `0` xong hoặc bỏ qua, `1` lỗi, `2` sai tên job.

## Các job

| Job | Cron (giờ VN) | Làm gì |
|---|---|---|
| `daily-run` | `0 8 * * *` | Giao các task đang chờ cho runner (`queue.dispatch`, theo giới hạn song song và ngân sách) |
| `rework-run` | `0 13 * * *` | Task PM "yêu cầu sửa" (`changes_requested`, dự án đang chạy) → `requeue` → giao |
| `watchdog` | `*/15 * * * *` | (1) Run mở quá `timeout + 10 phút` **và** không có log trong 10 phút → đóng run `timeout`, task `fail(timeout)`; retry/block theo luật RUN-01. (2) Task đã giao quá 30 phút mà runner chưa nhận → trả chỗ, gỡ job cũ trong BullMQ, giao lại. (3) Task `running` không có run mở, 10 phút không đổi → `fail(failed)`. Cuối cùng gọi giao task |
| `nightly-scan` | `0 2 * * *` | Chưa có bước quét SCA / E2E staging trong kế hoạch: ghi `skipped` kèm ghi chú |

Timeout của run theo phase: P3 = 90 phút, còn lại 45 phút (`runTimeoutMin`, shared). Ngưỡng của watchdog nằm ở `WATCHDOG` trong `packages/shared/src/scheduler.ts`.

## Lịch sử và không chạy chồng

- Mỗi lần chạy ghi một dòng `job_execution`: `job`, `trigger` (`cron` / `manual`), `triggeredBy`, `status` (`running` → `success` / `failed` / `skipped`), `result` (task đã giao, run đã gỡ…), `error`. Mỗi lần chạy cũng ghi audit `job.run`.
- Index unique một phần (`job` khi `status = 'running'`) chặn hai lần cùng job chạy song song, kể cả nhiều instance API. Lần đến sau ghi `skipped` "Lần chạy trước của job này đang chạy".
- Lần chạy dở quá 1 giờ (container chết giữa chừng) được đóng `failed` "Tiến trình bị ngắt giữa chừng" ở lần chạy kế tiếp.

## API

| Endpoint | Vai trò | Ghi chú |
|---|---|---|
| `POST /jobs/:job/run` | pm, scheduler | Chạy ngay. Trả `JobExecutionDto` (200, cả khi job `failed`/`skipped`). Job lạ → 400 |
| `GET /jobs/executions?job=&limit=` | pm, scheduler, reporter | Mới nhất trước, `limit` 1–200 (mặc định 50) |
| `GET /dashboard` | | Mỗi mục `schedule` có thêm `execution` = lần chạy gần nhất hôm nay (hoặc `null`) |

Console: nút **Run now** trên Dashboard = `POST /jobs/daily-run/run` (ghi `manual` và tên PM). Mục **Lịch hôm nay** hiện trạng thái thật: xong / đang chạy / lỗi / bỏ qua, "· chạy tay" khi PM bấm.

## Cài lịch trên Coolify (làm một lần sau khi merge)

```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> ./infra/coolify/sch-01-schedules.sh plan
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=<token> ./infra/coolify/sch-01-schedules.sh apply
```

- Tạo 4 Scheduled Task trên app `pm-api` (tên task = tên job, timeout 3600 s). Chạy lại được: task cùng tên đã đúng thì giữ, khác thì sửa, không tạo trùng.
- Giờ theo múi giờ server Coolify (Asia/Ho_Chi_Minh). Cron trong script phải khớp `JOB_CRON`; test `schedules-script.test.ts` kiểm tra.
- Kiểm tra: Coolify → pm-api → Scheduled Tasks → **Execute now** cho `nightly-scan` → log `nightly-scan: skipped …`; rồi `GET /jobs/executions` thấy dòng mới.

## Sự cố thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| `daily-run: failed … REDIS_URL` | pm-api chưa có `REDIS_URL`: kiểm tra biến môi trường, redeploy |
| Job luôn `skipped` | Có dòng `running` kẹt dưới 1 giờ (tiến trình đang chạy thật hoặc vừa chết). Đợi quá 1 giờ, hoặc PM sửa dòng đó thành `failed` |
| Task bị fail `timeout` dù runner còn chạy | Runner không gửi log quá 10 phút sau khi quá timeout của phase. Xem log run ở `/runs`; nâng `WATCHDOG.graceMin` nếu cần |
| Console mới mà API cũ (deploy pm-api lỗi) | Trang `/projects` vẫn mở, số thiếu hiện "–". Redeploy pm-api |
