# ADR-004 · Sandbox runner chạy bằng docker compose + systemd, ngoài Coolify

- **Ngày:** 16/12/2026
- **Trạng thái:** Đề xuất (chờ PM duyệt cùng PR)
- **Người quyết định:** PM (Mẫn)
- **Thay cho:** lựa chọn 1a của RUN-05 ("deploy bằng resource Docker Compose trên Coolify")

## Bối cảnh

RUN-05 dựng stack `infra/runner/docker-compose.yml`. Runner chỉ ở mạng `sandbox` (internal), ra Internet qua Squid (allowlist), tới API/Redis qua gateway. CI kiểm stack này đạt.

Khi PM tạo resource Docker Compose trên Coolify 4.7.11 (16/12/2026), compose Coolify render ra để deploy khác file trong repo ở hai điểm. Bật "Raw Compose Deployment" cũng không đổi:

| Coolify thêm | Hậu quả |
|---|---|
| Mạng của resource (bridge thường, có Internet) vào **mọi** service | Runner, postgres-test, redis-test nối thẳng ra Internet, bỏ qua Squid: allowlist mất tác dụng |
| `env_file: .env` (mọi biến của resource) vào **mọi** service | `RUNNER_TOKEN`, token Claude, mật khẩu Redis có trong egress, gateway, postgres-test, redis-test |

Ngoài ra Coolify chạy compose từ Base Directory, nên build context tương đối khác với `docker compose` thường.

## Quyết định

Chạy stack runner bằng `docker compose` trực tiếp trên VPS, quản lý bằng systemd, qua script `infra/runner/runnerctl.sh`:
- Mã nguồn: clone repo (public) vào `/opt/agentic-pm-runner`. Deploy theo commit/tag, không theo branch tự động.
- Secret: `/etc/agentic-pm/runner.env`, chủ root, quyền 600. Script kiểm quyền file và từ chối giá trị mẫu.
- Mỗi lần deploy đều chạy verify: từ host (mạng của từng container, secret không lọt sang container khác, không có docker.sock, user `node`) và từ trong runner (`verify-sandbox`). Verify FAIL thì dừng stack.
- Unit `agentic-pm-runner.service` khởi động lại stack khi VPS reboot.
- CI chạy đúng script này (`runnerctl.sh deploy`) trên stack thật, cùng file compose.

## Hệ quả

**Được:** file compose chạy đúng như đã kiểm trong CI. Không phụ thuộc cách Coolify render compose ở các bản sau. Cách ly được kiểm lại tự động ở mỗi lần deploy.

**Mất / rủi ro:**

| Rủi ro | Mức | Biện pháp |
|---|---|---|
| Secret runner nằm trên VPS, không ở Coolify Shared Variables (lệch quy ước CLAUDE.md) | Trung bình | File root 600, chỉ chứa secret của runner; script kiểm quyền. Xoay token theo runbook API-02 |
| Không có UI Coolify để xem log, deploy | Thấp | `runnerctl.sh status|logs|update` qua SSH |
| Deploy bản mới phải làm tay (SSH) | Thấp | `runnerctl.sh update [tag]`. Tự động hoá khi làm OPS (CD) |
| Build image runner chạy trên VPS, tốn CPU lúc build | Thấp | Build lúc ít tải. Sau này có thể kéo image từ GHCR (CI đã build) |

## Việc kéo theo

- `docs/runbook/RUN-05-sandbox.md`: thay phần PM làm tay bằng các bước SSH với `runnerctl.sh`.
- Xoá resource `pm-runner` (Docker Compose) đã tạo thử trên Coolify.
- `CLAUDE.md`: secret runner là ngoại lệ, nằm ở `/etc/agentic-pm/runner.env` (ghi chú ở mục Bảo mật).
