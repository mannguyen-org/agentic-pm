# RUN-01 · Queue BullMQ

Luật chọn job nằm ở `packages/shared/src/queue.ts`:
- `agentJobSchema`: dữ liệu của job.
- `compareCandidates`: thứ tự ưu tiên.
- `selectForDispatch`: chọn task khi còn chỗ.

Dispatcher ở `apps/api/src/queue`. Worker thật (clone repo, chạy Claude) là RUN-02.

Lựa chọn PM duyệt 15/12:
- **1a:** dispatcher trong API đếm chỗ trong Postgres, chỉ đẩy job khi còn chỗ. BullMQ global concurrency là chốt cứng phía worker.
- **2a:** retry đi qua state machine của task. BullMQ chỉ chạy mỗi job một lần.
- **3a:** dispatch tự chạy sau mỗi transition, và có `POST /queue/dispatch`.
- **4a:** test dùng Redis thật (CI có service Redis).

## Cách chạy
| Bước | Chi tiết |
|---|---|
| Chỗ chạy | Một task giữ chỗ khi `running`, hoặc khi `queued` mà đã có `dispatched_at` (đã đẩy job, runner chưa `start`). Mặc định toàn hệ thống 4 chỗ, mỗi dự án 2 |
| Chọn task | Lấy task `queued`, chưa giao, đã qua `not_before`, thuộc dự án `active`. Xếp: rework (task từng bị yêu cầu sửa) → deadline gần hơn (không deadline xếp sau) → priority → chờ lâu hơn |
| Giao | Trong một transaction có `pg_advisory_xact_lock`, nên nhiều instance API vẫn đúng. Đặt `dispatched_at`, ghi domain event `task.dispatched` và audit `queue.dispatch`, rồi `addBulk` vào BullMQ. Redis lỗi thì cả transaction rollback |
| Khi nào dispatch | Sau mỗi transition (trừ `start`); khi `POST /queue/dispatch` (PM, scheduler; dùng cho daily-run và watchdog ở SCH-01); và hẹn giờ đúng lúc task retry hết backoff |
| Run lỗi | Runner gửi `fail`. Queue tự `retry` với `not_before` = bây giờ + 10 phút. Hết 2 lượt retry hoặc lỗi `budget_exceeded` thì `block` (dead-letter), actor `scheduler:queue`, có domain event và audit |
| Kẹt | Còn lượt retry nhưng guard khác chặn (dự án hết ngân sách, phụ thuộc, phase): task giữ `failed` cho PM xử lý (`retry` sau khi nâng budget, hoặc `block`) |

Vào lại hàng đợi (`retry`, `requeue`, `unblock`) thì task trả chỗ: `dispatched_at` về null.

## Job (`agentJobSchema`)
| Trường | Nguồn |
|---|---|
| `taskId`, `projectId`, `agentRole`, `skill` | Task |
| `attempt` | `task.attempt + 1` |
| `model`, `budget.maxTokens` | `agent_profile` theo vai trò; chưa có profile thì `sonnet` / 200 000 |
| `budget.projectRemaining` | `token_budget` của dự án − token đã dùng; null là không giới hạn |
| `timeoutMin` | 45, riêng P3 là 90 |
| `rework`, `feedback` | Task từng bị request changes → markdown giống `GET /tasks/:id/feedback` |

Tên queue `agent-runs`. `jobId` = `<taskId>-<thời điểm giao, ms>`. Job hoàn tất giữ 1000 bản, lỗi giữ 5000 bản.

Worker (RUN-02) phải:
1. Dùng cùng `QUEUE_PREFIX`.
2. Kết nối với `maxRetriesPerRequest: null`.
3. Gọi `start` trước khi chạy, rồi `complete` hoặc `fail` qua API.

## Biến môi trường (API)
| Biến | Mặc định | Ghi chú |
|---|---|---|
| `REDIS_URL` | (trống) | Trống thì không giao job; `POST /queue/dispatch` trả 503; transition vẫn chạy |
| `QUEUE_PREFIX` | `apm` | Tách môi trường. Preview không dùng chung prefix với production |
| `QUEUE_GLOBAL_CONCURRENCY` | 4 | |
| `QUEUE_PROJECT_CONCURRENCY` | 2 | |
| `QUEUE_RETRY_BACKOFF_MS` | 600000 | 10 phút |

**Coolify:** `REDIS_URL` là shared variable (INF-04). Gắn vào `pm-api` thì dispatch bật ngay.

Trước khi có worker (RUN-02), job sẽ nằm chờ trong Redis và task giữ chỗ. Vì vậy chỉ bật `REDIS_URL` cho `pm-api` cùng lúc với runner.

## Kiểm tra
Đếm job đang chờ (Redis nội bộ, xem INF-04 để lấy mật khẩu):
```bash
redis-cli -h <redis> LLEN apm:agent-runs:wait
redis-cli -h <redis> ZCARD apm:agent-runs:failed
```

Xem task đang giữ chỗ:
```sql
SELECT t.id, t.status, t.dispatched_at, ph.project_id FROM task t JOIN phase ph ON ph.id = t.phase_id
WHERE t.status = 'running' OR (t.status = 'queued' AND t.dispatched_at IS NOT NULL);
```

Task `queued` có `dispatched_at` lâu mà không `start` là job bị mất (Redis mất dữ liệu). Cách xử lý tạm, cho tới khi watchdog SCH-01 làm việc này:
```sql
UPDATE task SET dispatched_at = NULL WHERE id = '<id>' AND status = 'queued';
```
Rồi gọi `POST /queue/dispatch`.

## Test
`apps/api/src/queue/queue.e2e.test.ts` cần `DATABASE_URL` và `REDIS_URL`:
```bash
docker compose -f docker-compose.dev.yml up -d
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/agentic_pm_test REDIS_URL=redis://localhost:6379 pnpm --filter @agentic-pm/api test
```
