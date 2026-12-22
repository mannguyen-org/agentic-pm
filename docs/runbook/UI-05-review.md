# UI-05 · Màn hình duyệt

`/inbox` liệt kê việc chờ anh quyết định: task chờ duyệt (bấm để mở màn duyệt) và gate chờ approve (bấm để mở trang dự án, approve gate ở đó như UI-04). Dashboard cũng dẫn thẳng vào từng việc.

## Duyệt trong 2 click

1. Inbox → bấm task (click 1): mở `/inbox/<taskId>`.
2. Bấm **Duyệt & tiếp tục** (click 2): không hỏi lại, chuyển sang task kế tiếp trong Inbox (hoặc về Inbox nếu hết) và báo "Đã duyệt".

## Bố cục

| Vùng | Nội dung |
|---|---|
| Header | Tên task, dự án · phase · agent · skill, số lần chạy. Nút **Từ chối**, **Yêu cầu sửa**, **Duyệt & tiếp tục** (phone: thanh nút cố định ở đáy) |
| Cột Inbox (màn ≥1024px) | Danh sách chờ duyệt bên trái, task đang mở được tô sáng (split view cho tablet) |
| Tab artifact + Diff | Mỗi artifact một tab (bản mới nhất). `.md` hiện Markdown (không chạy HTML thô), `.mmd` vẽ Mermaid (lỗi cú pháp thì hiện mã nguồn), file khác hiện theo dòng. Tab Diff đọc file thay đổi của PR qua GitHub App (chỉ đọc) |
| Comment theo dòng | Nút "+" cạnh mỗi đoạn: ghi comment, hiện "chưa gửi", bỏ được. Gửi kèm khi Yêu cầu sửa / Từ chối (hoặc Duyệt) |
| Cột phải | Checklist gate của phase (tick mục tay được; không bắt buộc để duyệt task), tóm tắt agent, thông tin run (model, skill@version, token, chi phí, thời gian), nhận xét cho lần chạy sau, lịch sử duyệt |

## Thao tác

| Thao tác | API | Ghi chú |
|---|---|---|
| Duyệt | `POST /tasks/:id/approve` | Gửi kèm nhận xét và comment nếu có |
| Yêu cầu sửa | `POST /tasks/:id/request-changes` | Cần nhận xét hoặc ít nhất 1 comment |
| Từ chối | `POST /tasks/:id/reject` | Bắt buộc lý do |
| Tick checklist | `PATCH /gates/:id/checklist` | Mục tự động không bấm được |

409 (task đã đổi trạng thái, vd. ai đó duyệt trước) → báo "Task không còn chờ duyệt", trang tải lại, nút quyết định ẩn. Mọi quyết định ghi audit ở API.

## API mới

| Endpoint | Quyền | Trả về |
|---|---|---|
| `GET /tasks/:id/review` | pm, reporter | Task, dự án, run mới nhất (token, chi phí, skill@version, PR), artifact bản mới nhất mỗi path, gate của phase, lịch sử duyệt |
| `GET /artifacts/:id/content` | pm, reporter | Nội dung text ≤1 MB; `unavailable`: `missing` / `too_large` / `binary`. 503 khi chưa cấu hình lưu trữ |
| `GET /tasks/:id/diff` | pm, reporter | File thay đổi của PR (tối đa 300 file, `truncated` nếu nhiều hơn). PR phải thuộc repo của dự án (409), GitHub lỗi → 502, chưa cấu hình GitHub App → 503 |

## Kiểm tra

1. Có task `awaiting_review`: mở Inbox, bấm task, thấy nội dung PRD, checklist, chi phí run.
2. Bấm Duyệt & tiếp tục → sang task kế tiếp, task cũ biến khỏi Inbox.
3. Task khác: "+" cạnh một đoạn → ghi comment → Yêu cầu sửa → lần chạy sau của agent nhận comment trong prompt (API-06).
4. Từ chối khi để trống lý do → báo lỗi, không gửi.
5. Tab Diff của task developer có PR: thấy file đổi; link "Mở PR trên GitHub".
