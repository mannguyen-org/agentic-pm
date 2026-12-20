# UI-01 · Khung PM Console

Next.js 15 (App Router) + Tailwind v4 + shadcn, theo mock Liquid Glass PM đã duyệt (desktop, tablet, phone). Bản này có: đăng nhập 2 bước, khung điều hướng, Dashboard tạm gọi `GET /auth/me`. Các màn khác hiện "chưa có trong bản này" kèm ID việc (UI-02…UI-10).

## Kiến trúc đăng nhập

| Việc | Cách làm |
|---|---|
| Gọi API | Trình duyệt gọi thẳng `https://api-pm.<domain>` (CORS `credentials: true`). Console và API cùng site nên cookie `apm_refresh` (httpOnly, SameSite=Strict, Path=/auth) vẫn được gửi |
| Đăng nhập | UI 2 bước (email + mật khẩu → mã TOTP 6 số) nhưng chỉ gửi **một** `POST /auth/login` |
| Access token | Chỉ giữ trong bộ nhớ (không localStorage). Coi hết hạn sớm 30 giây |
| F5 / mở tab mới | `POST /auth/refresh` bằng cookie; nhiều request cùng lúc chỉ refresh một lần |
| 401 giữa chừng | Refresh một lần rồi gửi lại; vẫn lỗi → về `/login?expired=1&next=…` |
| `?next=` | Chỉ nhận đường dẫn nội bộ (chặn open redirect) |

## Client API có type

| Bước | Lệnh |
|---|---|
| 1. Xuất spec từ code API (không cần server/DB) | `pnpm --filter @agentic-pm/api openapi:export` → `apps/console/openapi.json` |
| 2. Sinh client TanStack Query | `pnpm --filter @agentic-pm/console api:generate` → `apps/console/src/api/generated/` |
| 3. Commit cả hai | CI job **Console · OpenAPI drift · E2E** báo lỗi nếu spec/client lệch code API |

Dùng: `import { useAuthControllerMe } from '@/api/generated/auth/auth'`. Mọi request đi qua `src/api/fetcher.ts` (gắn Bearer, refresh, ném `ApiError`).

## Việc PM làm trong Coolify

| Bước | Ở đâu | Giá trị |
|---|---|---|
| 1 | `pm-console` → Environment Variables | `API_PUBLIC_URL=https://api-pm.<domain>` (runtime, không cần build lại) |
| 2 | `pm-api` → Environment Variables | `CORS_ORIGINS` có `https://pm.<domain>` (và origin preview nếu dùng) |
| 3 | Redeploy `pm-console` (và `pm-api` nếu sửa bước 2) | Mở `https://pm.<domain>/login`, đăng nhập bằng tài khoản PM + mã 2FA |

Thiếu `API_PUBLIC_URL` ở production: trang báo lỗi cấu hình (health check `/api/health` vẫn xanh). Ở dev mặc định `http://localhost:3001`.

## Kiểm thử

| Lệnh | Nội dung |
|---|---|
| `pnpm --filter @agentic-pm/console test` | Unit: phiên đăng nhập, fetcher, config, `?next`, nav, form login, component |
| `pnpm --filter @agentic-pm/console test:e2e` | Playwright (desktop + phone) với API giả bằng route mock: chưa đăng nhập → /login, đăng nhập → Dashboard, F5 giữ phiên, sai mã, đăng xuất. Trình duyệt có sẵn: đặt `PW_CHROMIUM_PATH` |
