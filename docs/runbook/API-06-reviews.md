# API-06 · Reviews, comments & feedback

Luật nằm ở `packages/shared/src/review-feedback.ts`:
- `reviewAnchorSchema`: vị trí comment.
- `describeAnchor`: mô tả vị trí bằng chữ.
- `buildFeedbackMarkdown`: gói feedback thành markdown.

API ở `apps/api/src/reviews` và các endpoint duyệt trong `tasks`.

Lựa chọn PM duyệt 14/12:
- **1a:** `transitions` với approve / request_changes / reject cũng ghi review, theo cùng luật với endpoint riêng.
- **2a:** feedback gói mọi vòng request changes, mới nhất trước.
- **3a:** `anchor` có cấu trúc.
- **4a:** comment gửi cùng quyết định, một lần.

## Endpoint
| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `POST /tasks/:id/approve` | PM | `{feedback?, comments?}` |
| `POST /tasks/:id/request-changes` | PM | Cần `feedback` hoặc ít nhất 1 comment |
| `POST /tasks/:id/reject` | PM | `feedback` (lý do) bắt buộc |
| `POST /tasks/:id/transitions` | như API-04 | Với 3 sự kiện trên nhận thêm `feedback` / `comments` theo cùng luật. Sự kiện khác mà gửi kèm → 400 |
| `GET /reviews?status=pending` | PM | Review Inbox |
| `GET /tasks/:id/reviews` | mọi role | Lịch sử review kèm comment, mới nhất trước |
| `GET /tasks/:id/feedback` | PM, scheduler, runner | `{markdown, reviews}` cho lần chạy lại |

**Review Inbox** trả hai danh sách:
- `tasks`: mọi task `awaiting_review` của mọi dự án, xếp theo ưu tiên (critical → low) rồi chờ lâu nhất trước.
- `gates`: gate `open` có phase đang `awaiting_gate`.

**Comment:** `{artifactId?, anchor?, body}`, tối đa 100 comment mỗi lần.
- Artifact phải thuộc dự án của task, nếu không → 400.
- `anchor` nhận một trong ba dạng:
  - `{line}`: một dòng.
  - `{from, to}`: khoảng dòng, cần `from ≤ to`.
  - `{region: {x, y, w, h}}`: vùng trên mock, đơn vị %, không vượt ra ngoài.
- Dạng nào cũng nhận thêm `quote` tuỳ chọn (≤ 500 ký tự).

**Lỗi:**
- 400 khi thiếu feedback, artifact khác dự án, anchor sai, hoặc body rỗng.
- 409 khi task không ở `awaiting_review`.
- Lỗi xảy ra thì không ghi gì: transaction huỷ toàn bộ.

## Ghi nhận
Mỗi quyết định ghi trong cùng transaction với việc đổi trạng thái:
- Một dòng `review` (decision `approve` / `changes` / `reject`) kèm các dòng `comment`.
- Domain event của task (`task.approved`, `task.changes_requested`, `task.rejected`), payload có `reviewId` và số comment.
- Audit `task.review` và `task.transition`.

Migration `20261214205752_api06_review_check` thêm CHECK: một review gắn đúng một trong `task_id` / `gate_id` (design mục 6). Đã kiểm DB dev: không có dòng vi phạm.

## Luồng rework (DoD)
```
PM request-changes (feedback + comment) → task changes_requested
scheduler/PM requeue → queued (attempt về 0)
runner start → GET /tasks/:id/feedback → markdown đưa vào lớp 5 của prompt (design 10.1)
```

Markdown gồm:
- Mỗi vòng một mục `## Vòng N`, vòng mới nhất đứng đầu và có ghi chú ưu tiên.
- Nhận xét tổng quát của vòng đó.
- Comment nhóm theo artifact (`path` + phiên bản), mỗi comment kèm vị trí và đoạn trích.

Comment không gắn artifact nằm dưới "Nhận xét chung".

## Kiểm chứng DoD
```bash
pnpm --filter @agentic-pm/shared test:coverage   # review-feedback.ts ép 100%
DATABASE_URL=postgresql://… pnpm --filter @agentic-pm/api test:coverage   # e2e reviews; src/reviews/** ép 100% statements/functions/lines
```

Test e2e "DoD" kiểm:
- Request changes kèm 3 comment trên 2 artifact.
- Requeue, rồi runner lấy feedback và thấy đủ nhận xét, comment, đường dẫn, phiên bản, vị trí.
- Sau vòng 2, feedback có cả hai vòng, mới nhất trước.

## Ngoài phạm vi
| Việc | Nội dung |
|---|---|
| RUN-xx | Runner lắp prompt và gọi `/feedback`; tạo artifact từ kết quả chạy |
| UI-xx | Màn hình Review Inbox, comment inline, nháp comment phía trình duyệt (4a) |
