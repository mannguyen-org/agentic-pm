# RUN-05 · Sandbox runner trên VPS dùng chung

Runner chạy chung VPS với Coolify, control plane và app của khách (ADR-001). Vì vậy runner phải bị cách ly mạng và giới hạn tài nguyên.

Mã nguồn:
- Stack: `infra/runner/docker-compose.yml` (+ `docker-compose.ci.yml`, `ci.env` chỉ dùng cho CI).
- Cài, cập nhật, kiểm trên VPS: `infra/runner/runnerctl.sh`, mẫu biến `infra/runner/runner.env.example`.
- Proxy egress (Squid): `infra/runner/egress/`.
- Gateway (HAProxy TCP): `infra/runner/gateway/`.
- Runner:
  - `apps/runner/src/disk.ts`: kiểm đĩa, dọn workspace.
  - `apps/runner/src/proxy.ts`: fetch đi qua proxy.
  - `apps/runner/src/verify-sandbox.ts`: kiểm cách ly.

Lựa chọn PM duyệt 15/12:
- **1a → ADR-004 (16/12):** ban đầu định deploy bằng resource Docker Compose trên Coolify. Coolify 4.7.11 tự gắn mạng có Internet và `env_file: .env` vào mọi service (kể cả khi bật Raw Compose), phá cách ly. Vì vậy stack chạy bằng `docker compose` + systemd qua `infra/runner/runnerctl.sh`, secret ở `/etc/agentic-pm/runner.env` (xem [ADR-004](../decisions/ADR-004-runner-ngoai-coolify.md)).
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
Job **Sandbox runner** trong `ci.yml` chạy ở mỗi PR, bằng đúng `runnerctl.sh deploy` mà PM chạy trên VPS:
- shellcheck script; `check-env` từ chối file mẫu chưa điền;
- dựng stack thật;
- `fake-api` và `fake-redis` đóng vai dịch vụ trên mạng `coolify`;
- kiểm từ host: runner, postgres-test, redis-test chỉ ở mạng `sandbox`; egress, gateway, postgres-test, redis-test không có secret của runner; không container nào mount `docker.sock`; runner chạy user `node`;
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
VPS đã nâng lên ≥ 4 vCPU / 16 GB (PM xác nhận 15/12). Mọi lệnh chạy qua SSH bằng user `deploy` (có sudo).

### 0. Dọn thử nghiệm trên Coolify
Nếu đã tạo resource `pm-runner` (Docker Compose) trên Coolify: **không deploy**, xoá nó (Configuration → Danger Zone → Delete). Service token `runner` đã tạo vẫn dùng lại được.

### 1. Chuẩn bị giá trị
| Giá trị | Lấy ở đâu |
|---|---|
| Service token role `runner` | `POST /auth/service-tokens` `{"name":"runner-vps","role":"runner"}` (API-02). Token chỉ hiện một lần |
| Tên ổn định của `pm-api` | Container **app** của Coolify mặc định tên `<UUID>-<thời điểm deploy>`, đổi sau mỗi deploy, nên gateway không tìm được. Coolify → pm-api → Configuration → Advanced: bật tên container ổn định (Consistent Container Names / Custom Container Name), Save, Redeploy. Kiểm bằng lệnh alias bên dưới: container production phải có alias đúng bằng UUID (đã gặp 16/12), preview là `<UUID>-pr-N`. Dùng `API_UPSTREAM=<UUID pm-api>:3001`. Database (Redis) thì tên luôn = UUID |
| UUID và mật khẩu Redis `agentic-pm-redis` | Coolify → trang database: URL và tab Configuration |
| UUID Postgres production | Như trên (chỉ để verify kiểm runner **không** tới được) |
| Token Claude | `claude setup-token` (RUN-03) |
| Domain S3 public | Domain `s3-pm…` của Garage (API-03) |

Kiểm nhanh tên nội bộ: `docker ps --format '{{.Names}}' | grep <UUID>`. Kiểm alias của các container pm-api (production phải có alias = UUID, preview `-pr-N` thì không): `docker inspect <container> --format '{{json .NetworkSettings.Networks.coolify.Aliases}}'`.

### 2. Lấy mã nguồn
```bash
sudo git clone https://github.com/mannguyen-org/agentic-pm /opt/agentic-pm-runner
```

### 3. Tạo file biến
```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh install
```
Lần đầu lệnh này chỉ tạo `/etc/agentic-pm/runner.env` (root, 600) từ mẫu rồi dừng. Điền giá trị thật:
```bash
sudo nano /etc/agentic-pm/runner.env
```
Thay mọi chỗ `<...>`. `RUNNER_REDIS_URL` trỏ tới **`gateway:6379`**, không phải UUID Redis. Chỉ điền một trong `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY`.

### 4. Bật hàng đợi ở pm-api (Coolify)
Đặt `REDIS_URL` cho pm-api = `redis://default:<mật khẩu>@<UUID redis>:6379` (Is Secret), kiểm `GITHUB_*` (RUN-02), `QUEUE_PREFIX` trùng với runner (mặc định `apm`). Redeploy pm-api, `/health` trả 200.

### 5. Cài và deploy
```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh install
```
Lần này script: kiểm `runner.env` → cài `agentic-pm-runner.service` (tự chạy khi VPS khởi động) → build (lần đầu 5–10 phút) → khởi động → **verify**. Đạt khi cuối cùng in `Sandbox đạt (host + trong runner).`

| Thấy | Xử lý |
|---|---|
| `LỖI trong /etc/agentic-pm/runner.env` | Sửa đúng các dòng được liệt kê, chạy lại install |
| `không thấy mạng docker 'coolify'` | Coolify chưa chạy hoặc khác tên mạng; báo Claude |
| `FAIL … ở các mạng` hoặc `nối thẳng được …` | Stack đã tự dừng. Không chạy lại; gửi output cho Claude (đã không có secret) |
| `FAIL qua proxy tới …` | DNS/firewall outbound của VPS (INF-01) |
| `FAIL không gọi được API qua gateway` | `API_UPSTREAM` không resolve được: pm-api chưa có tên ổn định (bước 1), hoặc chưa redeploy pm-api sau khi đặt |
| `FAIL` Redis | Sai `REDIS_UPSTREAM` hoặc mật khẩu trong `RUNNER_REDIS_URL` |

### 6. Chạy thử một task thật
Trên Console, dự án sandbox (repo `agentic-pm-sandbox`), tạo task nhỏ. Cần thấy: log realtime → run xong → PR trên `agentic-pm-sandbox` → artifact tải được (Garage) → task `awaiting_review`. Upload artifact lỗi: kiểm `EGRESS_EXTRA`, rồi `runnerctl.sh deploy`.

### Vận hành hằng ngày
| Việc | Lệnh (`sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh …`) |
|---|---|
| Xem trạng thái | `status` |
| Xem log | `logs` (mặc định 200 dòng, có giờ), `logs 1000`, hoặc một service: `logs 50 runner` |
| Kiểm lại cách ly | `verify` |
| Cập nhật lên main mới nhất | `update` |
| Cập nhật/quay về bản cụ thể | `update <tag hoặc commit>` |
| Đổi biến (token, EGRESS_EXTRA…) | sửa `runner.env` rồi `deploy` |
| Dừng | `stop` (hoặc `sudo systemctl stop agentic-pm-runner`) |
| Gỡ hẳn | `uninstall` (giữ `runner.env`) |

**Theo dõi đĩa:** log của run có dòng `Cảnh báo: Đĩa workspace đã dùng …%` từ 80%. Từ 90% job bị từ chối; dọn đĩa VPS (`docker system df`, `docker image prune -a`). Từ HRD-03, cảnh báo gửi qua Telegram.

Phần "một run nặng không làm Console/API chậm quá ngưỡng" sẽ đo ở QA-02.
