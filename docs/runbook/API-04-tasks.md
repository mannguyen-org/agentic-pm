# API-04 · Workflow engine: state machine Task

Luật chuyển trạng thái nằm ở `packages/shared/src/task-machine.ts` (hàm thuần, Console dùng lại để bật/tắt nút). API ở `apps/api/src/tasks`. Lựa chọn PM duyệt 14/12: **1a** outbox `domain_event` ghi cùng transaction, **2a** `POST /tasks/:id/transitions {event}` kiểm quyền theo từng sự kiện, **3a** `unblock`/`requeue` đặt lại `attempt = 0`, **4a** guard ngân sách cấp dự án.

## Bảng chuyển trạng thái
| Sự kiện | Từ → Tới | Ai bắn | Guard | attempt | Domain event |
|---|---|---|---|---|---|
| `queue` | draft → queued | PM, scheduler | Q | giữ | `task.queued` |
| `start` | queued → running | runner | | +1 | `run.started` |
| `complete` | running → awaiting_review | runner | | giữ | `run.completed` |
| `fail` | running → failed | runner (bắt buộc `reason`: failed/timeout/budget_exceeded) | | giữ | `run.failed` |
| `retry` | failed → queued | PM, scheduler | còn lượt + Q | giữ | `task.queued` |
| `block` | failed → blocked | scheduler | hết lượt hoặc lỗi budget | giữ | `task.blocked` |
| `unblock` | blocked → queued | PM | Q | về 0 | `task.queued` |
| `approve` | awaiting_review → approved | PM | | giữ | `task.approved` |
| `request_changes` | awaiting_review → changes_requested | PM | | giữ | `task.changes_requested` |
| `reject` | awaiting_review → rejected | PM | | giữ | `task.rejected` |
| `requeue` | changes_requested → queued | PM, scheduler | Q | về 0 | `task.queued` |

**Q** (guard đưa vào hàng đợi), xét theo thứ tự:
1. `dependencies_approved`: mọi task phụ thuộc đã `approved`.
2. `phase_active`: phase của task đang `active` (khoá phase khi `pending` / `awaiting_gate` / `approved`).
3. `budget_available`: tổng `tokens_in + tokens_out` của mọi `agent_run` trong dự án nhỏ hơn `project.token_budget` (null = không giới hạn).

**Retry** tối đa 2 lần (design 5.1), tức được chạy tối đa 3 lần:
- `retry` chỉ khi `attempt ≤ 2` và lỗi không phải `budget_exceeded`.
- Hết lượt hoặc lỗi do budget thì scheduler `block`, chờ PM `unblock`.

`approved` và `rejected` là trạng thái cuối.

## Endpoint
| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `POST /projects/:id/tasks` | PM | Tạo `draft`. Phase phải `active` (nếu không → 409). `dependsOn` phải cùng dự án (nếu không → 400) |
| `GET /projects/:id/tasks` · `GET /tasks/:id` | mọi role | Có `allowedEvents`: các sự kiện người gọi bắn được ngay (reporter: rỗng) |
| `PATCH /tasks/:id` | PM | Chỉ khi `draft` (nếu không → 409). Đổi `dependsOn` mà tạo vòng → 409 kèm đường đi của vòng |
| `POST /tasks/:id/transitions` | PM, scheduler, runner | Body `{event, reason?}` |

Mã lỗi của `transitions`:
| Mã | Khi nào |
|---|---|
| 400 | Sự kiện lạ, hoặc `fail` thiếu hay sai `reason` |
| 403 | Vai trò không được bắn sự kiện đó (vd. runner `queue`, PM `start`) |
| 409 | Không hợp lệ từ trạng thái hiện tại (message nêu trạng thái) |
| 409 | Guard không qua: `error.details = ["<tên guard>"]` |
| 409 | Request khác vừa đổi task (khoá lạc quan bằng `updateMany where status + attempt`) |

Mọi transition hợp lệ ghi ba thứ trong **một transaction**:
- `task`: `status`, `attempt`, `last_failure`.
- Một dòng `domain_event`.
- Một dòng `audit_log` (`task.transition`).

Tạo và sửa task ghi `task.created` (domain event) và `task.create` / `task.update` (audit).

## Outbox `domain_event`
| Cột | Ý nghĩa |
|---|---|
| `type` | `task.created`, `task.queued`, `run.started`, … |
| `aggregate_type`, `aggregate_id` | `task`, id task |
| `project_id` | Để Console / báo cáo lọc theo dự án |
| `payload` | `{event, from, to, attempt, reason?}` |
| `actor` | `pm:<email>` hoặc `<role>:<tên token>` |
| `published_at` | `null` = chưa phát; RUN-01 sẽ đọc các dòng này và đẩy sang BullMQ / Hermes rồi đánh dấu |

Migration `20261214183710_api04_task_workflow`:
- Bảng `domain_event`.
- Cột `task.last_failure`, kèm CHECK chỉ nhận `failed` / `timeout` / `budget_exceeded`.

## Kiểm chứng DoD
```bash
pnpm --filter @agentic-pm/shared test:coverage   # 9 trạng thái × 11 sự kiện × 3 role; task-machine.ts ép 100% mọi chỉ số
DATABASE_URL=postgresql://… pnpm --filter @agentic-pm/api test:coverage   # e2e tasks; src/tasks/** ép 100% statements/functions/lines
```
Riêng `src/tasks` không ép 100% branches: tsc sinh nhánh cho decorator metadata mà test không chạm tới được.

## Ngoài phạm vi (việc sau)
| Việc | Nội dung |
|---|---|
| API-05 | Tự sinh task theo phase template; mở / khoá phase khi gate được duyệt |
| API-06 | Review có feedback, gắn với `request_changes` |
| RUN-01 | Đọc outbox, đẩy job BullMQ; runner gọi `start` / `complete` / `fail` |
| API-08 | Lịch và ưu tiên |
| API-09 | Ngân sách theo task / agent và cảnh báo |
