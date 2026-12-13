# DB-01 · Database: schema, migration, seed

Schema: `apps/api/prisma/schema.prisma` (Prisma 7, driver adapter `pg`) · 15 bảng, mô tả ở design mục 6.
Script Coolify: `infra/coolify/db-01-api-db.sh` (plan/apply).

## Máy dev
```bash
docker compose -f docker-compose.dev.yml up -d
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/agentic_pm
pnpm --filter @agentic-pm/api db:migrate      # prisma migrate dev (tạo migration mới khi đổi schema)
pnpm --filter @agentic-pm/api db:seed         # idempotent: 11 agent profile
pnpm --filter @agentic-pm/api db:reset        # chỉ chạy với DB local hoặc *_test
```
Test tích hợp: `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/agentic_pm_test pnpm test`. Thiếu `DATABASE_URL` thì test DB bị bỏ qua; CI luôn chạy (service `postgres:16`).

## Quy tắc
| Quy tắc | Lý do |
|---|---|
| Không sửa migration đã merge, đổi schema = migration mới | Migration đã chạy trên production |
| Enum trong schema phải khớp `packages/shared` | `schema.test.ts` kiểm tra, lệch thì CI đỏ |
| `audit_log` chỉ ghi thêm | Trigger chặn UPDATE/DELETE |
| Preview của `pm-api` có `DATABASE_URL` **rỗng** (không phải "không có") | Thiếu biến preview thì Coolify vẫn đưa biến production vào container preview lúc chạy, preview sẽ chạy migration lên DB production. Biến rỗng ghi đè; kiểm: `api-pm-pr-<n>/health` báo `db: not_configured` |

## Production (Coolify, app `pm-api`)
| Mục | Giá trị |
|---|---|
| `DATABASE_URL` | URL nội bộ của `agentic-pm-postgres` cho production; preview = rỗng |
| Migration | Chạy khi container mới khởi động (CMD trong `apps/api/Dockerfile`): có `DATABASE_URL` thì `prisma migrate deploy` trước, rồi mới `node dist/main.js` |
| Pre-deployment command | **Để trống.** Coolify chạy lệnh này trong container *cũ* (image cũ, migration cũ) |
| Seed (một lần, idempotent) | Coolify → `pm-api` → **Terminal** → `node dist/db/seed-cli.js` |

Kiểm tra sau deploy: log deployment có `All migrations have been successfully applied`; seed in `Seed xong: 11 agent profile`.

Migration lỗi hoặc không kết nối được DB → container mới thoát, healthcheck fail, Coolify giữ container cũ. Sửa bằng migration mới, không sửa tay DB.
