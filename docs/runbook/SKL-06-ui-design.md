# SKL-06 · Skill ui-design

Task P2 "Thiết kế giao diện" (Designer, skill `ui-design`) viết vào repo dự án:
- `docs/02-design/ui/`: design token, sitemap, user flow (Mermaid);
- `design/mockups/`: mock HTML tĩnh dùng Tailwind, mỗi màn có `<meta name="story">`, và `index.html` làm mục lục.

Skill ở repo `agentic-pm-skills`, `skills/ui-design/` (1.0.0).

DoD: mock phủ 100% story `@must`/`@should`, có ảnh chụp desktop và mobile.

## Kiểm tự động sau run

Sau mỗi run `ui-design` thành công, runner làm các bước sau **trước khi push**, nên CSS và ảnh nằm luôn trong branch của agent:

| Bước | Cách | Ở đâu |
|---|---|---|
| Build CSS | `tailwindcss -i assets/tailwind.css -o assets/app.css --minify` trong `design/mockups/` (Tailwind CLI 4.3.5 trong image, không mạng). Từ chối `@plugin`, `@config`, `@import` ngoài `tailwindcss`, vì các chỉ thị này chạy được JS hoặc kéo file khác vào | `apps/runner/src/mock.ts` |
| Chụp màn | Mọi `design/mockups/**/*.html` trừ `index.html` gốc, `assets/`, `screenshots/` (tối đa 80 màn). Chụp ở khổ desktop 1440×900 và mobile 390×844, toàn trang, cao tối đa 6.000 px. Kết quả ghi vào `design/mockups/screenshots/<màn>-desktop.png` và `-mobile.png` | như trên |
| Độ phủ story | `<meta name="story" content="stories/…feature">` của các màn, đối chiếu với story `@must`/`@should` (story chưa gắn MoSCoW cũng tính là bắt buộc) | `packages/shared/src/mock-check.ts` |
| Sơ đồ | Render các khối Mermaid trong `docs/02-design/ui/` bằng mmdc (như SKL-05) | như trên |
| Commit | `docs(design): CSS và ảnh chụp mock UI (runner)`, rồi push cùng commit của agent | `apps/runner/src/run-job.ts` |
| Ghi kết quả | PR có mục **Kiểm mock UI** (x/y story có màn, a/b ảnh, r/d sơ đồ, danh sách story thiếu). Audit `run.complete` có `mockCheck` (`passed`) | `apps/api/src/runs/run-results.service.ts` |

Log run có các dòng:
- `kiểm mock: 9/9 story có màn hình, 12 màn hình, chụp được 24/24 ảnh, 2/2 sơ đồ render được`
- `đã commit CSS và ảnh chụp mock UI`

### G3 tự tick `mock_covers_stories` (3a)

Mục G3 "Mock UI phủ toàn bộ story" giờ là mục **auto**, giống G2 `stories_gherkin`. Mục chỉ được tick khi đủ cả ba điều kiện:
- có ít nhất 1 màn;
- 100% story bắt buộc có màn;
- chụp được mọi ảnh.

Kết quả trượt thì mục không được tick. Lần chạy lại đạt thì mục được tick. Mỗi lần ghi kết quả có audit `gate.metrics` (`mockStoriesRequired`, `mockStoriesUncovered`, `runId`). Chỉ áp dụng khi gate G3 đang `open`.

Dự án tạo trước bản này lưu mục đó với `auto: false`. API tự chuyển mục sang `auto: true` ở lần nhận `mockCheck` đầu tiên, không cần migration. Sau đó PM không tick tay mục này được nữa (`setManualItem` từ chối mục auto).

### An toàn khi chụp màn

Mock là HTML do agent viết, nên được coi là không tin cậy:
- **Server tĩnh cục bộ**: một server HTTP riêng trên `127.0.0.1`, cổng ngẫu nhiên, chỉ phục vụ thư mục `design/mockups`. Server chỉ nhận GET và HEAD, kiểm `realpath` nên link tượng trưng trỏ ra ngoài thư mục cũng bị chặn.
- **Chặn mạng**: Chromium (playwright-core) chặn mọi request không thuộc origin của server đó, gồm CDN, ảnh, iframe và `fetch`. Có test chứng minh bằng một server "gián điệp" không nhận được request nào. Service worker và tải file bị tắt.
- **Môi trường sạch**: Chromium và Tailwind chạy với env chỉ gồm `PATH`, `HOME` và `TMPDIR` tạm (Tailwind thêm `NODE_PATH`), nên không thấy token hay secret của runner. Container vẫn giữ rootfs read-only, `cap_drop: ALL` và egress allowlist (RUN-05).

### Chạy tay trên một thư mục (trong container runner)

```bash
sudo docker exec agentic-pm-runner-runner-1 node /app/dist/mock-cli.js /workspaces/<thư mục repo>
```

## Image runner

| Thay đổi | Ghi chú |
|---|---|
| `@tailwindcss/cli` 4.3.5 (npm global), `TAILWIND_NODE_PATH` trỏ tới `node_modules` của CLI | CLI cài global không tự resolve được `@import "tailwindcss"` |
| `playwright-core` 1.66.1 là dependency của runner, `CHROMIUM_PATH=/usr/bin/chromium-browser` | Dùng lại Chromium đã có từ SKL-05, không tải trình duyệt |
| Bước smoke lúc build: build CSS và chụp một mock mẫu (2/2 ảnh, 1/1 story) | Hỏng thì CI đỏ |

Image to thêm khoảng 50 MB so với SKL-05 (đo khi build thử: 2,70 GB lên 2,75 GB).

## Lệch kế hoạch

Ảnh chụp được **commit vào branch** (`design/mockups/screenshots/`), không tải lên làm artifact, vì mỗi run tối đa 50 artifact, mà 25 màn đã ra 50 ảnh. PM xem ảnh trong PR. Hiển thị ảnh trên Console để ở UI-07. Deploy mock thành site tĩnh để ở CF-02 (`design/mockups/` tự chứa, có `index.html`).

## Thứ tự triển khai

API chỉ nhận `mockCheck` từ bản này (schema `strict`), nên phải lên trước runner.

| Bước | Việc | Lệnh / thao tác |
|---|---|---|
| 1 | Merge PR `agentic-pm` → pm-api tự deploy | GitHub |
| 2 | Runner lên `main` (build image mới) | `sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh update` |
| 3 | Kiểm đĩa VPS | `df -h /` và `sudo docker system df` |
| 4 | Merge PR repo skills → task P2 thiết kế giao diện tự ghim skill `ui-design` | GitHub |
| 5 | Chấm eval trên VPS | xem dưới |

## Chấm eval

```bash
cd /opt/agentic-pm-skills && git pull
```

```bash
sudo bash /opt/agentic-pm-runner/infra/runner/runnerctl.sh eval /opt/agentic-pm-skills --skill ui-design
```

| Eval | Đầu vào | Kiểm |
|---|---|---|
| `shop-ui` | PRD + 3 story shop quần áo (VNPay, GHN, đồng bộ Shopee) | Phủ 3 story, trạng thái VNPay lỗi 30 phút, back-office "Giao shipper", huỷ do hết hàng, tách vai trò, user flow, token khớp `@theme`, dữ liệu thật, responsive, không ngoài phạm vi |
| `hr-ui` | PRD + 2 story nghỉ phép (duyệt 2 cấp + 48 giờ, giấy bác sĩ) | Phủ 2 story, "Chờ giám đốc duyệt", chuyển cấp sau 48 giờ, tải file ≤ 5 MB, "Không có quyền xem", vai trò, lịch sử duyệt |

Ngoài điểm giám khảo, eval chỉ đạt khi cấu trúc đủ:
- đủ `tokens.md`, `sitemap.md`, `user-flows.md` (có Mermaid), `index.html`, `assets/tailwind.css`;
- mọi màn khai story;
- không có tài nguyên ngoài;
- mock-cli của runner báo **100% story có màn, chụp được mọi ảnh, Mermaid render 100%**.

Eval gọi `/app/dist/mock-cli.js`, nên phải chạy qua `runnerctl.sh eval`.

## Giới hạn

- Profile Designer mặc định không có Bash, nên agent không tự chạy được `mock-cli` trong run; runner kiểm sau run. Agent cũng không xem được ảnh chụp của chính nó.
- Độ phủ chỉ đếm các file `.feature` có trong repo. Chức năng PRD nhắc tới mà chưa có story thì không bị đòi màn.
- Chất lượng thẩm mỹ, đúng luồng, khả năng truy cập do PM duyệt bằng ảnh ở G3; runner chỉ kiểm độ phủ và chụp được.
