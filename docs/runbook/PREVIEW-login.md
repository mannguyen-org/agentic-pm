# Preview theo PR: đăng nhập được

Mỗi PR có hai bản preview: `pm-pr-<số>.<domain>` (console) và `api-pm-pr-<số>.<domain>` (API).

## Vì sao trước đây không đăng nhập được

| Thiếu | Hậu quả |
|---|---|
| Console preview gọi API **production** (`API_PUBLIC_URL` chép từ production) | CORS chặn, trang báo "Không kết nối được API" |
| `CORS_ORIGINS` chỉ có `https://pm.<domain>` | Như trên |
| API preview không có `DATABASE_URL` (DB-01) | Không có tài khoản, không đăng nhập được |

## Cấu hình (chỉ biến **preview**, production không đổi)

| App | Biến preview | Giá trị |
|---|---|---|
| pm-console | `API_PUBLIC_URL` | `https://api-pm-pr-{pr}.<domain>`. `{pr}` lấy từ tên miền console |
| pm-api | `CORS_ORIGINS` | `https://pm.<domain>,https://pm-pr-*.<domain>`. `*` chỉ khớp số PR |
| pm-api | `DATABASE_URL` | Cùng Postgres, database riêng `agentic_pm_preview` |

```bash
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> ./infra/coolify/preview-env.sh plan
COOLIFY_URL=https://<coolify-domain> ROOT_DOMAIN=<domain> ./infra/coolify/preview-env.sh apply
```

Chỉ apply khi `main` đã có code đọc `{pr}` và mẫu `pm-pr-*`, nếu không preview của PR cũ sẽ báo lỗi cấu hình. Script không in giá trị `DATABASE_URL`. `db-01-api-db.sh` chỉ xoá `DATABASE_URL` preview nếu nó trỏ vào DB production.

## Database preview

- Mọi PR preview dùng chung `agentic_pm_preview`. Container khởi động thì `prisma migrate deploy` tự tạo DB (lần đầu) và chạy migration.
- PR có migration lỗi chỉ hỏng DB preview. Làm lại từ đầu: xoá DB `agentic_pm_preview` rồi redeploy preview, sau đó tạo lại tài khoản.
- Preview không có `REDIS_URL`: Run now báo lỗi hàng đợi, là bình thường.
- File tải lên ở preview vẫn vào bucket S3 dùng chung, khác key với production.

## Tạo tài khoản PM (một lần)

Coolify → pm-api → Preview Deployments → PR đang mở → Terminal:
```bash
node dist/auth/pm-setup-cli.js
```
Nhập email, mật khẩu, quét QR 2FA, nhập mã. Nên dùng mục 2FA khác production cho dễ phân biệt. Xong thì xoá màn hình Terminal.

## Kiểm tra

1. Mở `https://pm-pr-<số>.<domain>/login`, đăng nhập bằng tài khoản preview.
2. `https://pm.<domain>` vẫn đăng nhập như cũ.
3. Nếu prod lỗi CORS (không nên xảy ra vì biến production không đổi): đặt lại `CORS_ORIGINS=https://pm.<domain>` cho production rồi redeploy pm-api.
