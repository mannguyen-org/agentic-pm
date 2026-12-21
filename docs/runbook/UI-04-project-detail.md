# UI-04 · Chi tiết dự án

Trang `/projects/<id>` (bấm vào dự án ở Dashboard). Số liệu tự tải lại mỗi 10 giây, khi quay lại tab trình duyệt và ngay sau mỗi thao tác, nên không cần reload.

## Bố cục

| Vùng | Nội dung |
|---|---|
| Header | Mã · tên, khách, repo, ngân sách token, chip trạng thái. Nút **Tạm dừng** (có hỏi lại) / **Chạy tiếp**, **Run now** |
| Stepper | P0–P7, phase hiện tại nổi bật. Dưới mỗi phase là gate: đã duyệt / từ chối / chờ anh duyệt / chưa tới. Bấm gate để mở dialog |
| Tổng quan | Tiến độ %, task phase hiện tại đã duyệt, số task chờ anh duyệt, số task cần sửa, agent đang làm |
| Yêu cầu & Q&A | File yêu cầu (tải về, tải thêm), câu hỏi cho khách: đánh dấu đã gửi, ghi câu trả lời |
| Board | 5 cột: Chờ (draft, queued), Đang chạy, Chờ duyệt, Cần sửa (failed/blocked/changes requested, chip lý do), Done. Lọc theo phase |
| Artifacts | Theo thư mục: loại, version mới nhất / số version, phase, task, đã duyệt hay chưa |
| Deployments, Security, Chi phí | Chỗ giữ, làm ở UI-09, UI-08, API-09 |

## Thao tác

| Thao tác | API | Ghi chú |
|---|---|---|
| Tick mục checklist tay của gate | `PATCH /gates/:id/checklist` | Mục tự động (hệ thống tick) không bấm được |
| Approve gate | `POST /gates/:id/approve` | Chỉ bật khi đủ checklist, phase hết task dở, dự án đang chạy. 409/422 hiện lỗi trong dialog |
| Tạm dừng / Chạy tiếp | `PATCH /projects/:id` `{status}` | Audit ở API |
| Run now | `POST /projects/:id/start` | Đưa task draft của phase hiện tại vào hàng đợi. Tắt khi dự án tạm dừng |
| Tải thêm file | `POST …/requirements` → PUT presign → `…/complete` | Giống wizard (UI-03) |
| Câu hỏi | `POST …/questions/:qid/send`, `…/answer` | |

## API mới

`GET /projects/:projectId/artifacts` (pm, scheduler, runner, reporter): mỗi path một dòng, bản mới nhất, kèm `versions`, `phase`, `taskId`, `taskTitle`. 404 khi không có dự án.

## Kiểm tra

1. Mở một dự án đang chạy, tab Board: thấy task đúng cột.
2. Để trang mở, cho một task đổi trạng thái (agent chạy xong): trong ≤10 giây thẻ chuyển cột, không reload.
3. Bấm gate của phase hiện tại: dialog liệt kê lý do chưa approve được; tick đủ, approve → phase sau mở.
4. Tạm dừng → chip "tạm dừng", Run now tắt; Chạy tiếp → bật lại.
