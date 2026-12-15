# RUN-02 · Runner skeleton

Mã nguồn:
- Runner: `apps/runner/src`.
- Endpoint cấp quyền repo: `apps/api/src/github`.
- Hằng số dùng chung: `packages/shared/src/runner.ts`.

RUN-02 chưa gọi Claude. Executor hiện chỉ là bản giữ chỗ: đẩy branch `agent/<task>` lên remote rồi báo `complete`. RUN-03 thay nó bằng Claude Code headless.

Lựa chọn PM duyệt 15/12:
- **1a:** chỉ API giữ private key của GitHub App. Runner xin token qua `POST /tasks/:id/repo-access`.
- **2a:** dùng git CLI (execFile). Token đi qua biến môi trường `GIT_CONFIG_*`, không nằm trong URL hay tham số dòng lệnh.
- **3a:** heartbeat là key Redis có TTL.
- **4a:** chưa deploy runner lên production cho tới RUN-03.

## Luồng một job
| Bước | Chi tiết |
|---|---|
| 1. Nhận job | Worker BullMQ đọc queue `agent-runs` với prefix `QUEUE_PREFIX` (phải trùng API). Dữ liệu được kiểm bằng `agentJobSchema` |
| 2. `start` | `POST /tasks/:id/transitions {event:'start'}`. Nếu không phải 200 (task đã đổi trạng thái), runner bỏ job và ghi log |
| 3. Workspace | Tạo `<WORKSPACES_DIR>/<jobId>`. Nếu thư mục đã có (job chạy chồng) thì lỗi |
| 4. Xin quyền repo | `POST /tasks/:id/repo-access` (role runner). API kiểm tra: task `running`, dự án có `repoUrl` thuộc org. Sau đó API cấp installation token cho đúng 1 repo (`contents:write`, `pull_requests:write`, sống khoảng 1 giờ) và ghi audit `repo.access` (không ghi token) |
| 5. Clone + branch | `git clone --depth 50`. Nếu branch `agent/<task>` đã có trên remote (rework) thì checkout branch đó, nếu chưa có thì tạo mới. Commit đứng tên `agentic-pm-bot` |
| 6. Executor | RUN-02: `git push`, rồi `complete` |
| 7. Kết thúc | Thành công: `complete`. Lỗi bất kỳ: `fail` với reason `failed`, queue tự retry hoặc block (RUN-01). Workspace luôn bị xoá. Thông điệp lỗi git đã che token |

## Heartbeat (Redis)
| Key | Giá trị | TTL |
|---|---|---|
| `<prefix>:runner:<runnerId>` | JSON `{runnerId, taskId, at}` | 90 giây, làm mới mỗi 30 giây |
| `<prefix>:run:<taskId>` | `runnerId` | như trên, bị xoá khi task chạy xong |

Key mất nghĩa là runner chết. Watchdog (SCH-01) dựa vào đó để trả task kẹt về hàng đợi.

## Biến môi trường
**Runner:**

| Biến | Bắt buộc | Mặc định | Ghi chú |
|---|---|---|---|
| `API_URL` | có | | URL nội bộ của pm-api |
| `RUNNER_TOKEN` | có | | Service token role `runner` (API-02). Secret, đặt trong Coolify |
| `REDIS_URL` | có | | Cùng Redis với API |
| `QUEUE_PREFIX` | không | `apm` | Phải trùng API |
| `WORKSPACES_DIR` | không | `/workspaces` | Đường dẫn tuyệt đối |
| `RUNNER_ID` | không | `HOSTNAME` | |
| `RUNNER_CONCURRENCY` | không | `1` | Tối đa 8. RUN-05 giữ 1 |

**pm-api (để mở endpoint repo-access):**

| Biến | Ghi chú |
|---|---|
| `GITHUB_ORG` | Tên org GitHub |
| `GITHUB_APP_ID` | Từ GH-02 |
| `GITHUB_APP_PRIVATE_KEY_B64` | PEM mã hoá base64. Secret, chỉ đặt trong Coolify |

Hai biến App phải đặt cùng nhau. Thiếu cấu hình GitHub thì endpoint trả 503, còn API vẫn chạy bình thường.

## Việc PM làm tay
1. **Smoke với repo sandbox** (DoD), chạy trên máy có key của App (không dán key vào chat hay repo):
   ```bash
   GITHUB_APP_ID=<id> GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem \
     pnpm --filter @agentic-pm/runner smoke -- --repo agentic-pm-sandbox
   ```
   Kết quả đúng là 3 dòng `PASS`:
   - clone và tạo branch;
   - branch có trên remote;
   - đã xoá branch.
2. **Gắn `GITHUB_*` cho pm-api** trong Coolify (Shared Variables). Làm khi chuẩn bị RUN-03, không bắt buộc ngay.
3. **Chưa deploy runner** và chưa gắn `REDIS_URL` cho pm-api cho tới RUN-03 (4a). Image runner đã có git, chạy user `node`, không mount `docker.sock`.
