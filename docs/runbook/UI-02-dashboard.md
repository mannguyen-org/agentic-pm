# UI-02 · Dashboard

Màn đầu tiên sau khi đăng nhập (`/`). Số liệu lấy từ một request `GET /dashboard`, tính trực tiếp trên DB.

## Số liệu và cách tính

| Khối | Cách tính (giờ Việt Nam, Asia/Ho_Chi_Minh) |
|---|---|
| Dự án đang chạy | Dự án `active`. Ghi chú: số dự án chưa xong còn câu hỏi **blocking** chưa trả lời (open, sent) |
| Đang chờ anh duyệt | Task `awaiting_review` + gate `open` của phase `awaiting_gate`. Khớp `GET /reviews` |
| Agent runs hôm nay | Run có `started_at` từ 00:00 hôm nay: xong (`success`), failed (`failed`, `timeout`, `budget_exceeded`), đang chạy (chưa có `ended_at`), huỷ |
| Chi phí | Tổng `cost_usd` của run bắt đầu hôm nay và từ ngày 1 của tháng. Ngân sách tháng làm ở API-09 |
| Bảng dự án | Dự án chưa `done`. Tiến độ = (số phase đã duyệt gate + tỉ lệ task approved của phase hiện tại, bỏ task rejected) / 8. Dự án có việc chờ PM lên đầu |
| Review Inbox | Tối đa 5 gate + 5 task, cùng thứ tự với Review Inbox |
| Lịch hôm nay | Theo design mục 11. daily-run: số run bắt đầu 08:00–13:00; rework-run: 13:00–hết ngày. Báo cáo 18:00 chỉ hiện "đã qua giờ" (chưa có số liệu gửi). 02:00 là đêm nay |

Console tự tải lại mỗi 30 giây, khi quay lại tab và sau khi bấm Run now.

## Run now

Nút **Run now** gọi `POST /queue/dispatch` (mỗi task được giao ghi một audit `queue.dispatch`): giao ngay các task `queued` vào chỗ trống, không đợi 08:00/13:00.

| Kết quả | Console hiện |
|---|---|
| Có task được giao | "Đã giao N task cho agent." |
| Không có task sẵn sàng | "Không có task nào sẵn sàng để chạy." |
| 503 | "Chưa cấu hình hàng đợi (REDIS_URL)…" → kiểm `REDIS_URL` của `pm-api` trong Coolify |

## Đối chiếu với DB sau khi deploy

Trên VPS, chạy với DB của `pm-api` rồi so với Dashboard:

```sql
SELECT count(*) FROM project WHERE status = 'active';
SELECT count(*) FROM task WHERE status = 'awaiting_review';
SELECT count(*), coalesce(sum(cost_usd), 0) FROM agent_run
WHERE started_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh';
```

Test tự động `apps/api/src/dashboard/dashboard.e2e.test.ts` so mọi con số với các câu SQL kiểu này.
