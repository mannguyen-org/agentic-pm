# API-02 · Xác thực & phân quyền

Code `apps/api/src/auth`. Lựa chọn PM duyệt 14/12: **1a** bảng `pm_user` + CLI, **2a** đăng nhập một bước, **3a** refresh cookie 12h xoay vòng, **4a** tắt `/docs` ở production.

## Ai gọi API bằng gì
| Principal | Cách xác thực | Quyền |
|---|---|---|
| PM (người) | `POST /auth/login` {email, password, totp} → access JWT 15 phút (header `Authorization: Bearer`) + cookie `apm_refresh` | Mọi route (mặc định route chỉ dành cho `pm`) |
| scheduler, runner | Service token `apm_…` (Bearer), PM tạo ở `/auth/service-tokens` | Chỉ route khai báo `@Roles(...)` có role đó |
| reporter (Hermes) | Service token, role `reporter` | **Chỉ GET/HEAD** trên route cho phép reporter; POST/PATCH/DELETE → 403 |
| Không đăng nhập | — | Chỉ route `@Public()`: `/health*`, `/auth/login|refresh|logout` |

Guard toàn cục **mặc định chặn**: route mới không khai báo gì = chỉ PM. Thêm quyền cho dịch vụ bằng `@Roles('pm','runner')`.

## Endpoint
| Endpoint | Ghi chú |
|---|---|
| `POST /auth/login` | Sai email/mật khẩu/mã đều trả 401 cùng thông báo. 5 lần / 15 phút / IP (`CF-Connecting-IP`) → 429. Sai 5 lần liền → khoá tài khoản 15 phút. Mã TOTP đã dùng không dùng lại được |
| `POST /auth/refresh` | Đọc cookie, cấp access token + cookie mới. Cookie cũ dùng lại → 401, thu hồi cả họ phiên, audit `auth.refresh.reuse`. Phiên sống tối đa 12h kể từ lúc đăng nhập |
| `POST /auth/logout` | 204, thu hồi phiên, xoá cookie |
| `GET /auth/me` | Mọi principal |
| `POST/GET/DELETE /auth/service-tokens` | Chỉ PM. Token chỉ hiện **một lần** lúc tạo; DB chỉ lưu SHA-256 |

Cookie `apm_refresh`: HttpOnly, SameSite=Strict, Path=/auth, Secure ở production.

## Lưu trữ
| Bảng | Nội dung |
|---|---|
| `pm_user` | email (chữ thường), argon2id hash, TOTP secret mã hoá AES-256-GCM bằng `AUTH_ENCRYPTION_KEY`, step TOTP cuối, số lần sai, `locked_until` |
| `auth_session` | Mỗi refresh token một dòng (SHA-256), `family_id` = một lần đăng nhập |
| `service_token` | Tên, role, SHA-256 token, `last_used_at`, `revoked_at` |

Audit: `auth.login.success|failed`, `auth.refresh.reuse`, `auth.logout`, `auth.token.create|revoke`, `auth.pm.setup`.

## Biến môi trường (thêm vào bảng ở API-01)
| Biến | Production | Preview |
|---|---|---|
| `JWT_SECRET` (≥ 32 ký tự) | Bắt buộc, sinh bởi script | Giá trị **riêng** |
| `AUTH_ENCRYPTION_KEY` (base64, 32 byte) | Bắt buộc, sinh bởi script | Giá trị **riêng** |
| `DOCS_ENABLED` | Không đặt (mặc định tắt) | `true` |

Thiếu hai secret → app không khởi động (healthcheck fail, Coolify giữ container cũ). **Phải chạy script trước khi deploy bản API-02.**

```bash
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=... infra/coolify/api-02-secrets.sh plan
COOLIFY_URL=https://<coolify-domain> COOLIFY_TOKEN=... infra/coolify/api-02-secrets.sh apply
```
Script không in giá trị secret, không ghi đè secret production đã có.

## Tạo tài khoản PM (sau khi deploy)
Coolify → `pm-api` → **Terminal** → container đang chạy:
```bash
node dist/auth/pm-setup-cli.js
```
Nhập email, mật khẩu (≥ 12 ký tự, không hiện), quét QR bằng app 2FA, nhập mã 6 số để xác nhận. Chạy lại với cùng email = đặt lại mật khẩu + 2FA, mở khoá, đăng xuất mọi phiên. Xong thì xoá màn hình Terminal.

Dev: `pnpm --filter @agentic-pm/api pm:setup`.

## Xoay secret
| Secret | Hệ quả khi đổi |
|---|---|
| `JWT_SECRET` | Mọi access token hết hiệu lực ngay; refresh vẫn dùng được (lấy access token mới) |
| `AUTH_ENCRYPTION_KEY` | Không giải mã được TOTP cũ → **phải chạy lại pm-setup**. Không đổi trừ khi bị lộ |
| Service token | Tạo token mới, cập nhật nơi dùng, rồi `DELETE /auth/service-tokens/:id` token cũ |

## Lưu ý
- Giới hạn theo IP dựa vào `CF-Connecting-IP`; ai gọi thẳng VPS (bỏ qua Cloudflare) có thể giả header. Khoá tài khoản sau 5 lần sai vẫn chặn đoán mật khẩu. Nên chỉ mở 443 cho dải IP Cloudflare (đề xuất ở HRD).
- Bộ đếm throttler nằm trong RAM: khởi động lại container thì reset (khoá tài khoản nằm trong DB nên không mất).
