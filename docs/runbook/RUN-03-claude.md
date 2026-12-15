# RUN-03 · Chạy Claude Code headless

Mã nguồn:
- Prompt 5 lớp, parse stream-json: `packages/shared/src/{prompt,run-events}.ts`.
- API: `apps/api/src/runs` (mở run, nhận log, SSE, huỷ, đóng run).
- Runner: `apps/runner/src/{executor,claude,event-sink,cancel,run-job}.ts`.

Lựa chọn PM duyệt 15/12:
- **1a:** log lưu trong Postgres (`run_event`), phát realtime qua Redis pub/sub, Console xem bằng SSE.
- **2c:** Claude Code CLI. Xác thực bằng **một trong hai**: `CLAUDE_CODE_OAUTH_TOKEN` (subscription, tạo bằng `claude setup-token`) hoặc `ANTHROPIC_API_KEY`. Đổi giữa hai loại chỉ cần đổi biến.
- **3a:** runner lấy ngữ cảnh dựng prompt từ API lúc mở run (`POST /tasks/:id/runs`).
- **4a:** PM huỷ run, lệnh đi qua Redis pub/sub. Phản hồi của `POST /runs/:id/events` cũng mang cờ huỷ làm đường dự phòng.

## Luồng một job
| Bước | Chi tiết |
|---|---|
| 1. `start` | Như RUN-02 |
| 2. Mở run | `POST /tasks/:id/runs` (runner): tạo `agent_run`, ghi audit `run.open`. Run cũ chưa đóng (runner chết) bị đóng với `failed`. Vai trò chưa có `agent_profile` thì tạo từ mặc định |
| 3. Clone + branch | Như RUN-02. Token GitHub được thêm vào danh sách che trong log |
| 4. Prompt | Lớp 1 profile → `--append-system-prompt` (cộng luật chung của runner). Lớp 2 skill: `.claude/skills/<skill>/SKILL.md` trong workspace (chưa có thì ghi `info`; SKL-01 sẽ mount). Lớp 3: Claude tự đọc `CLAUDE.md` của repo. Lớp 4 task, lớp 5 feedback (khi rework). Prompt đi qua stdin và được lưu ở `.agent/prompt.md` |
| 5. Claude | `claude -p --output-format stream-json --verbose --max-turns N --model M --allowedTools …`. Profile không khai báo tool thì dùng bộ mặc định: đọc/ghi file và git cục bộ, không push |
| 6. Log | Mỗi dòng stream-json thành event gọn (`init`, `text`, `tool_use`, `tool_result`, `result`, `error`, `info`), mỗi event tối đa 8 KB. Runner gửi theo lô mỗi 0,5 giây (≤ 500 event/lô). API bỏ trùng theo `seq`. API lỗi thì runner giữ lại gửi sau |
| 7. Dừng | Quá timeout (45 phút, P3 90 phút) → `timeout`. Vượt token (`min(budget lần chạy, còn lại của dự án)`, không tính cache read) → `budget_exceeded`. PM huỷ → `cancelled`. Dừng bằng SIGTERM, sau 10 giây SIGKILL |
| 8. Kết thúc | Thành công: runner push branch, `POST /runs/:id/finish` (token, chi phí), rồi `complete` (từ RUN-04: `POST /runs/:id/complete`, xem `RUN-04-run-result.md`). Lỗi: `finish` với trạng thái lỗi, rồi `fail(reason)`. Workspace luôn bị xoá |

**Hết hạn mức subscription:** Claude trả `Claude AI usage limit reached…` (hoặc lỗi 429). Runner ghi log "Hết hạn mức subscription Claude" và báo `fail(failed)`. Queue retry sau 10 phút, hết lượt thì block.

**Huỷ:** task `fail(cancelled)` bị block ngay, không retry tự động. PM muốn chạy lại thì `unblock`.

## API mới
| Method | Path | Role | Ghi chú |
|---|---|---|---|
| POST | `/tasks/:id/runs` | runner | Mở run, trả ngữ cảnh 5 lớp. 409 nếu task không `running` |
| POST | `/runs/:id/events` | runner | `{events:[{seq,at,kind,text}]}`, trả `{accepted, cancelRequested}`. 409 nếu run đã đóng |
| GET | `/runs/:id/events?after=N` | pm, reporter | Log đã lưu (tối đa 5000 dòng) |
| GET | `/runs/:id/stream` | pm | SSE: phát lại log cũ (hỗ trợ `Last-Event-ID`), rồi log mới, `event: end` khi run đóng, `event: ping` mỗi 25 giây. 503 nếu chưa có Redis |
| GET | `/runs/:id` | pm, reporter | Chi tiết run |
| POST | `/runs/:id/cancel` | pm | 202. Audit `run.cancel`, phát lệnh huỷ |
| POST | `/runs/:id/finish` | runner | `{exitStatus, tokensIn, tokensOut, costUsd}`. Audit `run.finish` |

Migration `run03_run_event`:
- Bảng `run_event` (khoá `run_id, seq`).
- Thêm cột `agent_run.cancel_requested_at`.
- CHECK `last_failure` thêm `cancelled`.
- Audit gắn dự án cho entity `agent_run`.

## Biến môi trường runner (thêm so với RUN-02)
| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | một trong hai | Subscription (Pro/Max). Tạo bằng `claude setup-token` trên máy PM. Secret, đặt trong Coolify |
| `ANTHROPIC_API_KEY` | một trong hai | API key trả theo token. Secret. Đặt cả hai biến thì runner không khởi động |
| `CLAUDE_BIN` | không | Mặc định `claude` (image đã cài, ghim version) |

Claude chỉ nhận `PATH`, `HOME`, `LANG`… và đúng một biến xác thực. Claude **không** thấy `RUNNER_TOKEN`, `REDIS_URL` hay token GitHub. Agent vẫn có thể đọc biến xác thực của chính nó nếu profile cho phép `Bash` không giới hạn. RUN-05 (sandbox, egress allowlist) sẽ giới hạn thêm.

## Việc PM làm tay
1. **Tạo token subscription** (nếu dùng Pro): trên máy anh, chạy lệnh dưới đây rồi lưu token vào Coolify. Không dán token vào chat hay repo.
   ```bash
   claude setup-token
   ```
2. **Smoke với Claude thật** (DoD). Log hiện realtime trên terminal:
   ```bash
   GITHUB_APP_ID=<id> GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem CLAUDE_CODE_OAUTH_TOKEN=<token> pnpm --filter @agentic-pm/runner smoke:claude -- --repo agentic-pm-sandbox
   ```
   Cần cài sẵn `claude` trên máy (hoặc đặt `CLAUDE_BIN`). Kết quả đúng:
   - `PASS clone …`;
   - các dòng log có mốc thời gian (`init`, `tool_use`, `text`…);
   - `PASS Claude: success, token …`;
   - `PASS branch … có trên remote`;
   - `PASS đã xoá …`.

   Chi phí ước tính một lần smoke: vài nghìn token Sonnet.
3. **Xem SSE trên preview hoặc production** (sau khi deploy API). Lấy access token PM, rồi:
   ```bash
   curl -N -H "Authorization: Bearer <access token>" https://<api>/runs/<runId>/stream
   ```
4. **Chưa deploy runner** cho tới RUN-05 (sandbox, egress allowlist), vì giờ runner đã gọi Claude thật. Gắn `REDIS_URL` cho pm-api khi deploy runner.
