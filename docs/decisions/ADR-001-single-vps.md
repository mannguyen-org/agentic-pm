# ADR-001 · Chạy toàn bộ hệ thống trên 1 VPS

- **Ngày:** 02/12/2026
- **Trạng thái:** Đã chấp nhận
- **Người quyết định:** PM (Mẫn)
- **Thay cho:** Phụ lục A, câu hỏi #3 trong `docs/design/design.md` (trước đó đề xuất "VPS riêng cho Server B")

## Bối cảnh

Thiết kế ban đầu tách hai máy: Server A (Coolify, control plane, app của khách) và Server B (worker node, chỉ chạy Agent Runner). Lý do tách là agent build/test tốn CPU/RAM, và agent chạy code chưa tin cậy nên cần cách ly khỏi production.

Lúc làm INF-01, VPS duy nhất hiện có (Hostinger, chạy Coolify) đã được bootstrap và đăng ký nhầm vào Coolify dưới tên `server-b`. PM quyết định không thuê máy thứ hai.

## Quyết định

Toàn bộ hệ thống chạy trên **một VPS duy nhất**, chính là VPS Hostinger đang chạy Coolify (gọi là "VPS" thay cho "Server A/B"): Coolify, Orchestrator API, Console, Hermes, Postgres, Redis, MinIO, Agent Runner và app của khách. Trong Coolify chỉ có server `localhost`.

## Hệ quả

**Được:** đỡ chi phí và công vận hành, không cần mạng nội bộ hay Tailscale giữa hai máy, độ trễ giữa runner và Redis/API gần như bằng 0.

**Mất / rủi ro:**

| Rủi ro | Mức | Biện pháp bù |
|---|---|---|
| Agent chạy code chưa tin cậy **trên cùng host với Coolify và production** | Cao | RUN-05 bắt buộc: không mount `docker.sock`, chạy non-root, `cap_drop: ALL`, `no-new-privileges`, rootfs read-only trừ `/workspaces`, network riêng (không gắn vào network `coolify`), egress allowlist qua proxy |
| Runner ngốn CPU/RAM làm chậm production | Cao | Giới hạn `cpus`/`mem_limit`/`pids_limit` cho runner và service test; BullMQ concurrency = 1; ưu tiên chạy job nặng ngoài giờ |
| Đầy disk vì workspace và image | Trung bình | Dọn `/workspaces` sau mỗi run; giữ Docker cleanup của Coolify (ngưỡng 80%); bật cảnh báo disk |
| Một điểm lỗi duy nhất: mất VPS là mất hết | Trung bình | Backup Postgres + MinIO off-site hằng ngày (INF-04), thử restore (HRD-02) |
| Cấu hình hiện tại **2 vCPU / 8 GB RAM** chưa đủ cho Coolify + DB + MinIO + runner + app của khách | Cao | Nâng gói VPS lên ≥ 4 vCPU / 16 GB (nâng tại chỗ, vẫn 1 máy) **trước RUN-05**. Cân nhắc bỏ Gitea (đã chọn GitHub) và hoãn GlitchTip để tiết kiệm RAM |

## Việc cần làm theo quyết định này

- INF-01 đổi thành **"Harden VPS"** (script ở `infra/vps/`, runbook ở `docs/runbook/INF-01-harden-vps.md`).
- RUN-05 đổi thành **"Sandbox runner trên VPS dùng chung"**, thêm giới hạn tài nguyên và cách ly mạng.
- Xoá entry `server-b` trùng lặp trong Coolify và thu hồi key `server-b`.
- Theo dõi CPU/RAM trong M1. Nếu Pilot 1 (QA-02) cho thấy runner ảnh hưởng tới production thì xem lại ADR này (thuê thêm worker).
