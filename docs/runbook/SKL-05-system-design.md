# SKL-05 · Skill system-design

Task P2 "Thiết kế hệ thống" (Architect, skill `system-design`) viết `docs/02-design/` trong repo dự án: C4 mức 1–3, sequence, ERD (Mermaid), ADR, `openapi.yaml` 3.1, `deploy-coolify.md` và bảng truy vết story → thiết kế. Skill ở repo `agentic-pm-skills`, `skills/system-design/` (1.0.0).

DoD: mọi sơ đồ Mermaid render được, Spectral 0 error.

## Kiểm tự động sau run

Giống kiểm story của SKL-03: sau mỗi run `system-design` thành công, runner tự kiểm rồi gửi kết quả (`designCheck`) kèm `POST /runs/:id/complete`.

| Kiểm | Cách | Ở đâu |
|---|---|---|
| Mermaid render | Mọi khối ` ```mermaid ` trong `docs/02-design/**/*.md` và file `.mmd`, render từng khối bằng `mmdc` (Chromium trong image runner), lỗi ghi file và dòng mở khối | `apps/runner/src/design.ts` |
| OpenAPI | `docs/02-design/openapi.yaml` lint bằng Spectral `spectral:oas` (recommended). Nâng lên **error**: thiếu `operationId`, operation không có response 4xx (`apm-operation-4xx`), schema trong `components` không có `type` (`apm-schema-type`), file không phải OpenAPI (`unrecognized-format`) | như trên |
| Ghi kết quả | PR có mục **Kiểm thiết kế (Mermaid, OpenAPI)**: ✅/❌ số sơ đồ render được, số error/warning Spectral, danh sách lỗi. Audit `run.complete` có `designCheck` (`passed`) | `packages/shared/src/design-check.ts`, `apps/api/src/runs/run-results.service.ts` |

G3 vẫn tick tay (3a): PM xem mục kiểm trong PR khi tick "C4 + ERD + OpenAPI nhất quán". Kiểm trượt thì **Yêu cầu sửa** task, ghi "sửa lỗi ở mục Kiểm thiết kế của PR".

Log run có dòng `kiểm thiết kế: 6/6 sơ đồ Mermaid render được, openapi.yaml 0 error, 3 warning`. Mỗi sơ đồ mất khoảng 1–2 giây.

Chạy tay trên một thư mục (trong container runner):

```bash
sudo docker exec agentic-pm-runner-runner-1 node /app/dist/design-cli.js /workspaces/<thư mục repo>
```

## Image runner

| Thay đổi | Ghi chú |
|---|---|
| `chromium`, `ttf-dejavu` (apk), `@mermaid-js/mermaid-cli` 11.17.1 (npm, không tải Chrome của puppeteer) | Image nặng thêm khoảng 1,3 GB (Chromium kèm thư viện ~0,7 GB, mermaid-cli ~0,5 GB). Build có bước render thử, Chromium hỏng thì CI đỏ |
| `/opt/mmdc/puppeteer.json`: Chromium hệ thống, `--no-sandbox` | Container không root, không có user namespace nên Chromium không tự sandbox được. Chromium chỉ render file Mermaid cục bộ; container vẫn rootfs read-only, `cap_drop: ALL`, mạng ra ngoài qua egress allowlist (RUN-05) |
| Spectral (`@stoplight/spectral-*`) là dependency của runner | Chạy trong tiến trình runner, không gọi mạng |

## Thứ tự triển khai

API chỉ nhận `designCheck` từ bản này (schema `strict`). Runner mới gửi `designCheck` cho run `system-design`, nên API phải lên trước.

| Bước | Việc | Lệnh / thao tác |
|---|---|---|
| 1 | Merge PR `agentic-pm` → pm-api tự deploy | GitHub |
| 2 | Runner lên `main` (build image mới, lâu hơn thường vài phút vì có Chromium) | `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update` |
| 3 | Kiểm đĩa VPS còn đủ (image to hơn ~1,3 GB) | `df -h /` và `sudo docker system df` |
| 4 | Merge PR repo skills → task P2 tự ghim skill `system-design` theo SHA | GitHub |
| 5 | Chấm eval trên VPS | xem dưới |

Task P2 đã giao trước bước 4 sẽ lỗi khi nạp skill (chưa có `skills/system-design`): sau bước 4 bấm **Chạy lại** trên trang Runs.

## Chấm eval

```bash
cd /opt/agentic-pm-skills && git pull
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill system-design
```

| Eval | Đầu vào | Kiểm |
|---|---|---|
| `shop-design` | PRD + 3 story shop quần áo (VNPay, GHN, đồng bộ Shopee) | Hệ thống ngoài trong C4, worker cho việc 30 phút / 5 phút, webhook trong OpenAPI, sequence có nhánh lỗi, ERD, NFR, Nghị định 13, ADR, truy vết |
| `hr-design` | PRD + 2 story nghỉ phép (duyệt 2 cấp + 48 giờ, giấy bác sĩ) | SSO Microsoft 365, job chuyển cấp, ERD, file nhạy cảm riêng tư + 403, nhật ký 2 năm, dữ liệu tại VN |

Ngoài điểm giám khảo, eval chỉ đạt khi đủ file `docs/02-design/`, có ADR, có bảng truy vết, OpenAPI 3.1, **Mermaid render 100% và Spectral 0 error** (eval gọi `/app/dist/design-cli.js` của image runner, nên phải chạy qua `runnerctl.sh eval`).

## Giới hạn

- Profile Architect mặc định chỉ có công cụ đọc/ghi file (không Bash), nên agent không tự chạy được `design-cli` trong run; skill có quy tắc viết Mermaid/OpenAPI và bước tự soát, runner kiểm sau. Muốn agent tự kiểm thì phải thêm `Bash` vào profile Architect (bảng `agent_profile`; Console chưa có màn Settings cho việc này). Cân nhắc: agent sẽ chạy được lệnh trong sandbox.
- Kiểm "C4 + ERD + OpenAPI nhất quán" chưa tự động: skill tự soát theo bảng truy vết, PM duyệt ở G3.
