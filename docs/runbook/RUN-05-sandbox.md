# RUN-05 · Sandbox runner trên VPS dùng chung

Runner chạy chung VPS với Coolify, control plane và app của khách (ADR-001). Vì vậy runner phải bị cách ly mạng và giới hạn tài nguyên.

Mã nguồn:
- Stack: `infra/runner/docker-compose.yml` (+ `docker-compose.ci.yml`, `ci.env` chỉ dùng cho CI).
- Proxy egress (Squid): `infra/runner/egress/`.
- Gateway (HAProxy TCP): `infra/runner/gateway/`.
- Runner:
  - `apps/runner/src/disk.ts`: kiểm đĩa, dọn workspace.
  - `apps/runner/src/proxy.ts`: fetch đi qua proxy.
  - `apps/runner/src/verify-sandbox.ts`: kiểm cách ly.

Lựa chọn PM duyệt 15/12:
- **1a:** deploy bằng resource "Docker Compose" trên Coolify. Secret vẫn đặt trong Coolify. Sau deploy chạy `verify-sandbox`. Verify FAIL ở mục "nối thẳng được …" nghĩa là Coolify đã gắn thêm một mạng có Internet cho service: chuyển sang phương án b (mục cuối runbook).
- **2a:** egress qua Squid. Chỉ cho `CONNECT` tới cổng 443 của các domain trong allowlist, chặn IP nội bộ, có log truy cập.
- **3a:** runner gọi API và Redis qua gateway HAProxy, và gateway chỉ mở đúng 2 đích này. Upload artifact đi qua domain S3 public trong allowlist, vì URL đã ký phải đúng host.
- **4a:** runner tự kiểm đĩa trước mỗi job: từ 80% thì ghi cảnh báo vào log của run, từ 90% thì từ chối job (`fail(failed)`, queue retry sau). Khi khởi động, runner dọn workspace sót lại.

## Sơ đồ mạng
```
                 Internet (chỉ allowlist, cổng 443)
                          ▲
                     [egress: Squid] ── mạng "egress"
                          │
[runner] ── mạng "sandbox" (internal, không route ra ngoài) ── [postgres-test] [redis-test]
                          │
                     [gateway: HAProxy] ── mạng "coolify" ──▶ pm-api:3001, Redis:6379
```

| Service | Giới hạn | Bảo vệ |
|---|---|---|
| runner | 2 CPU, 4 GB (không swap), 512 pids, concurrency 1, 1 replica | Không root (`node`), rootfs read-only, `cap_drop: ALL`, `no-new-privileges`. `/workspaces` là volume. `/tmp` (1 GB) và `HOME` (2 GB) là tmpfs. Không có `docker.sock` |
| egress | 0,5 CPU, 256 MB | Như trên, user `squid` |
| gateway | 0,25 CPU, 128 MB | Như trên |
| postgres-test, redis-test | 1 CPU / 1 GB, 0,5 CPU / 384 MB | Dữ liệu nằm trên tmpfs, mất khi restart. Agent dùng qua `TEST_DATABASE_URL`, `TEST_REDIS_URL` |

**Allowlist mặc định:**
- `api.anthropic.com`
- `github.com`, `api.github.com`, `codeload.github.com`, `objects.githubusercontent.com`, `raw.githubusercontent.com`
- `registry.npmjs.org`
- `pypi.org`, `files.pythonhosted.org`

Thêm domain bằng `EGRESS_EXTRA` (ví dụ domain S3 public). Chỉ nhận tên miền đầy đủ, chữ thường. Wildcard (`.github.com`), IP và domain một cấp làm egress không khởi động.

Claude Code chạy với `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (RUN-03), nên không cần domain telemetry. Nếu log Squid có `TCP_DENIED` tới một domain mà agent thực sự cần, thêm domain đó qua `EGRESS_EXTRA`, rồi ghi lại trong runbook này.

## Kiểm DoD trong CI
Job **Sandbox runner** trong `ci.yml` chạy ở mỗi PR:
- dựng stack thật;
- `fake-api` và `fake-redis` đóng vai dịch vụ trên mạng `coolify`;
- chạy `verify-sandbox` bên trong runner;
- kiểm thêm: allowlist có wildcard thì egress không khởi động.

`verify-sandbox` kiểm các mục sau:

| Nhóm | Mục kiểm |
|---|---|
| Container | Không root, rootfs read-only, `/workspaces` ghi được, không có `docker.sock` |
| Không đi thẳng ra ngoài | Không nối thẳng được `1.1.1.1:443`, `8.8.8.8:53`, `api.github.com:443`. Không nối thẳng được các host trong `VERIFY_FORBIDDEN` |
| Proxy cho qua | `api.anthropic.com`, `github.com`, `registry.npmjs.org` (cổng 443) |
| Proxy chặn | `example.com`, cổng 80/22, `169.254.169.254` (metadata), `10.0.0.1`, `172.17.0.1`, `127.0.0.1`, HTTP thường |
| Dịch vụ nội bộ | API `/health` và Redis `PING` qua gateway; thấy `postgres-test`, `redis-test` |
| Đĩa | In % đĩa đã dùng của `/workspaces` |

## Việc PM làm tay (deploy lên VPS)
VPS đã nâng lên ≥ 4 vCPU / 16 GB (PM xác nhận 15/12).

1. **Tạo service token role `runner`** trên Console hoặc API (`POST /auth/service-tokens`, role `runner`). Không dán token vào chat.
2. **Lấy tên nội bộ** trên Coolify. Mỗi resource có một UUID; trên mạng `coolify`, container gọi nhau bằng UUID đó:
   - `pm-api`: UUID của app, cổng `3001`.
   - Redis `agentic-pm-redis`: UUID của database, cổng `6379`. Mật khẩu ở tab cấu hình của Redis.
3. **Tạo resource** trong project `agentic-pm`, environment `production`:
   - Chọn Docker Compose, nguồn là GitHub App, repo `agentic-pm`, branch `main`, compose file `/infra/runner/docker-compose.yml`.
   - **Không** bật "Connect to Predefined Network", vì gateway đã tự gắn vào mạng `coolify`.
   - Không gán domain cho service nào: runner không nhận request từ ngoài.
   - Đặt biến môi trường (các biến đánh dấu Secret thì bật Is Secret):

   | Biến | Giá trị | Secret |
   |---|---|---|
   | `RUNNER_TOKEN` | token ở bước 1 | ✔ |
   | `CLAUDE_CODE_OAUTH_TOKEN` (hoặc `ANTHROPIC_API_KEY`) | token tạo bằng `claude setup-token` (RUN-03) | ✔ |
   | `RUNNER_REDIS_URL` | `redis://default:<mật khẩu Redis>@gateway:6379` | ✔ |
   | `API_UPSTREAM` | `<UUID pm-api>:3001` | |
   | `REDIS_UPSTREAM` | `<UUID redis>:6379` | |
   | `EGRESS_EXTRA` | domain S3 public (domain `s3-pm…`), để upload artifact | |
   | `QUEUE_PREFIX` | trùng với `QUEUE_PREFIX` của pm-api (mặc định `apm`) | |

4. **Bật hàng đợi ở pm-api:** đặt `REDIS_URL` cho pm-api (cùng Redis) và kiểm `GITHUB_*` (RUN-02). Sau đó redeploy pm-api.
5. **Deploy stack**, rồi mở terminal của container `runner` (trong Coolify: tab Terminal; hoặc SSH vào VPS rồi `docker exec -it <container runner> sh`) và chạy:
   ```bash
   VERIFY_FORBIDDEN=<UUID pm-api>:3001,<UUID postgres>:5432,coolify:8080,coolify-db:5432 node dist/verify-sandbox.js
   ```
   Cần thấy dòng cuối `Sandbox đạt: không có đường ra ngoài allowlist`, và không có dòng FAIL nào.
   - FAIL ở mục `nối thẳng được …`: Coolify đã gắn thêm mạng có Internet. **Dừng stack ngay** và làm theo phương án b bên dưới.
   - FAIL ở mục `qua proxy tới …`: kiểm DNS và firewall của VPS (INF-01).
6. **Chạy thử một task thật** trên dự án sandbox. Log hiện trên Console, run kết thúc với PR và artifact trên Garage (DoD còn lại của RUN-04).
7. **Theo dõi đĩa:** log của run có dòng `Cảnh báo: Đĩa workspace đã dùng …%` từ 80%. Từ 90% job bị từ chối, PM cần dọn đĩa VPS (`docker system df`, image cũ). Từ HRD-03, cảnh báo sẽ gửi qua Telegram.

Phần "một run nặng không làm Console/API chậm quá ngưỡng" sẽ đo ở QA-02.

## Phương án b (khi Coolify gắn thêm mạng có Internet)
Chạy stack bằng `docker compose` trực tiếp trên VPS, ngoài Coolify:
1. Clone repo vào `/opt/agentic-pm-runner` (chỉ đọc, user deploy).
2. Tạo file `/etc/agentic-pm/runner.env` (chủ root, quyền 600) chứa các biến ở bước 3.
3. Chạy lệnh dưới đây, rồi tạo unit systemd chạy lại lệnh này khi VPS khởi động:
   ```bash
   docker compose -f infra/runner/docker-compose.yml --env-file /etc/agentic-pm/runner.env up -d --build
   ```
4. Chạy verify như bước 5.

Với phương án b, secret nằm trên VPS chứ không ở Coolify. Ghi việc này vào ADR trước khi làm.
