# API-07 · Audit log

Mã ở `apps/api/src/audit` và `apps/api/src/common/audit.ts`. Bảng `audit_log` (DB-01) thêm cột `project_id`, `ip`, `request_id` qua migration `*_api07_audit_context`.

Lựa chọn PM duyệt 14/12:
- **1a:** interceptor chỉ vá lỗ hổng. Request đã ghi audit nghiệp vụ thì không ghi thêm.
- **2a:** IP, requestId, dự án là cột riêng, có index.
- **3a:** append-only bằng trigger, có test. REVOKE để giai đoạn HRD (xem dưới).
- **4a:** PM và reporter đọc được audit.

## Ai ghi gì
| Nguồn | Action | Ghi chú |
|---|---|---|
| Service nghiệp vụ (`writeAudit`) | `project.*`, `task.*`, `gate.*`, `question.*`, `requirement.*`, `customer.create` | Cùng transaction với thay đổi. Rollback thì audit cũng rollback |
| Auth (`AuthService`) | `auth.login.*`, `auth.logout`, `auth.token.*`, `auth.refresh.reuse` | Như API-02 |
| AuthGuard | `auth.forbidden` | Người/dịch vụ đã đăng nhập gọi route không đủ quyền (403). `payload: {method, path}` |
| `AuditInterceptor` | `http.post` / `http.patch` / `http.put` / `http.delete` | Lưới an toàn: request ghi dữ liệu thành công mà handler không ghi audit nào. `entity = 'route'`, `entityId` = mẫu route |
| CLI `pm-setup` | `auth.pm.setup` | Không có IP/requestId |

Mỗi dòng ghi trong request tự mang:
- `ip`: lấy từ `CF-Connecting-IP` (ADR-003). Không có header thì lấy IP kết nối.
- `request_id`: lấy từ `X-Request-Id`, trùng với log pino và trường `requestId` của lỗi.

Hai giá trị này lấy qua AsyncLocalStorage (`audit/context.ts`), service không phải truyền tay.

`project_id` do trigger `audit_log_fill_project` tự điền theo `entity` khi người ghi để trống. Các entity được hỗ trợ: project, phase, task, gate, question, requirement_file, artifact. Entity khác (customer, pm_user, service_token, route) để NULL.

Thấy dòng `http.*` trong audit nghĩa là có route quên gọi `writeAudit`. Nên bổ sung audit nghiệp vụ cho route đó.

## Tra cứu
`GET /projects/:id/audit`, quyền PM và reporter. Kết quả mới nhất trước.

| Query | Ý nghĩa |
|---|---|
| `action` | Tiền tố: `gate.` lấy mọi quyết định gate, `gate.approve` chỉ lấy approve |
| `actor` | Khớp đúng: `pm:<email>`, `runner:<tên token>` |
| `entity` | `task`, `gate`, `question`... |
| `from`, `to` | ISO 8601 có múi giờ, tính cả hai đầu |
| `cursor` | Lấy `nextCursor` của trang trước. `null` là hết |
| `limit` | 1–100, mặc định 50 |

Trả về `{items: [{id, actor, action, entity, entityId, projectId, ip, requestId, payload, createdAt}], nextCursor}`.

Lỗi:
- Dự án không tồn tại → 404.
- Query sai hoặc thừa tham số → 400.
- runner, scheduler → 403. Lần gọi này cũng bị ghi `auth.forbidden`.

Truy theo một request (khi PM báo lỗi kèm `requestId`):
```sql
SELECT created_at, actor, action, entity, entity_id, ip FROM audit_log
WHERE request_id = '<requestId>' ORDER BY id;
```

## Bất biến (append-only)
- Trigger `audit_log_no_update_delete` (từ DB-01) chặn mọi UPDATE/DELETE, kể cả từ owner. Test e2e có kiểm tra.
- TRUNCATE vẫn được, chỉ dùng để reset DB test. Không chạy TRUNCATE trên production.
- Migration API-07 tắt trigger tạm thời trong transaction của chính nó để backfill cột mới `project_id`. Đây là ngoại lệ duy nhất, không lặp lại cách này.
- REVOKE: app đang kết nối bằng owner của bảng, nên REVOKE UPDATE/DELETE với owner không có tác dụng thật (owner tự cấp lại được). Làm ở giai đoạn HRD:
  1. Tạo role `app_rw` không phải owner.
  2. `GRANT SELECT, INSERT ON audit_log TO app_rw;` và không cấp UPDATE/DELETE.
  3. Đổi `DATABASE_URL` của API sang role đó.
  4. Migration vẫn chạy bằng owner.

## Kiểm tra sau deploy
1. Gọi một thao tác của PM trên Console (ví dụ sửa tên dự án).
2. `GET /projects/:id/audit?limit=1` → có `project.update` với `ip` là IP thật của PM, không phải IP của Traefik hay Cloudflare.
