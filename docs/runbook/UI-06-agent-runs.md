# UI-06 · Agent Runs & log realtime

Trang `/runs`: mọi lần agent chạy, mới nhất trước, tự tải lại mỗi 5 giây, khi quay lại tab và ngay sau mỗi thao tác. Bấm một run để xem log realtime.

## Bố cục

| Vùng | Nội dung |
|---|---|
| Header | Số run đang hiện, số đang chạy, số lỗi. Lọc **Dự án**, **Trạng thái** (Đang chạy / Xong / Lỗi = failed, timeout, hết ngân sách / Đã huỷ) |
| Bảng (≥768px) | Dự án, task (lần thử), agent · skill@version, thời gian, token, chi phí, trạng thái, nút Huỷ / Chạy lại. Bấm dòng để mở log ngay bên dưới |
| Thẻ (phone) | Cùng thông tin; bấm thẻ mở log toàn màn hình, nút **Đóng log** |
| Log | Khung tối, màu theo loại dòng (lỗi đỏ, kết quả xanh lá, tool xanh dương). Chấm xanh = realtime, cam = đang nối lại, xám = run đã kết thúc. Tự cuộn khi đang ở đáy; kéo lên đọc thì dừng cuộn |

Link giữ bộ lọc và run đang mở (`/runs?project=…&status=…&run=…`), gửi cho người khác mở đúng chỗ.

## Thao tác

| Thao tác | API | Ghi chú |
|---|---|---|
| Huỷ | `POST /runs/:id/cancel` | Hỏi lại một lần. Runner dừng Claude; task thành failed (cancelled) rồi bị chặn. Audit ở API |
| Chạy lại | `POST /tasks/:id/transitions` `{event: retry}` (task failed) hoặc `{event: unblock}` (task blocked) | Chỉ hiện khi run đã đóng và task failed/blocked. 409 khi hết lượt thử, dự án tạm dừng hoặc task đã đổi trạng thái |

## Log realtime

- Console đọc `GET /runs/:id/stream` (SSE) bằng `fetch` có Bearer token, không dùng `EventSource` (không gửi được header) và không đưa token lên URL.
- Rớt mạng: tự nối lại (1 s, tăng dần tới 15 s) với `?after=<seq cuối>`, không mất và không lặp dòng.
- API trả 503 (chưa cấu hình `REDIS_URL`): hiện log đã lưu (`GET /runs/:id/events`), ghi chú "chưa bật realtime".
- Giữ tối đa 5000 dòng trên màn hình; log đầy đủ lưu ở RUN-04.

## API mới

`GET /runs?projectId=&status=running|success|error|cancelled&limit=1..200&before=<next>` (pm, reporter): `{ runs, next }`, mới nhất trước, mỗi dòng có trạng thái (running hoặc exitStatus), dự án, task (trạng thái, lần thử), agent, skill@version, token, chi phí, PR. Tham số sai → 400.

## Kiểm tra

1. Có run đang chạy: mở `/runs`, bấm run → log hiện, chấm xanh "realtime"; dòng mới hiện trong < 2 giây.
2. Tắt Wi-Fi vài giây rồi bật lại → chấm cam, sau đó xanh, log tiếp tục, không lặp dòng.
3. Huỷ run → hỏi lại → "Đang huỷ"; vài giây sau run thành "đã huỷ", task bị chặn → nút Chạy lại.
4. Chạy lại → task vào hàng đợi; run mới xuất hiện khi runner nhận việc.
5. Qua Traefik: SSE không bị đệm (API gửi `X-Accel-Buffering: no`, ping 25 s).
