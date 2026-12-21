# API-01 · Khung Orchestrator API (NestJS)

App Coolify `pm-api` · `https://api-pm.<domain>` · code `apps/api`.

## Endpoint hạ tầng
| Endpoint | Dùng cho | Ghi chú |
|---|---|---|
| `GET /health` | Healthcheck của Coolify (liveness) | Không kiểm DB (PM chọn 13/12): DB chập chờn không làm Coolify rollback API. Trả `version`, `commit`, `uptimeS`, `db` |
| `GET /health/ready` | Giám sát (readiness) | `SELECT 1`; 503 nếu chưa cấu hình hoặc DB không trả lời |
| `GET /docs` | Swagger UI | Tắt ở production từ API-02 (`DOCS_ENABLED`), bật ở preview/dev |
| `GET /docs-json` | OpenAPI 3 | Nguồn để orval sinh client cho Console (UI-01); cùng điều kiện với `/docs` |

## Biến môi trường
| Biến | Bắt buộc | Ở đâu |
|---|---|---|
| `PORT` | không (3001) | Dockerfile |
| `NODE_ENV` | không | Dockerfile (`production`) |
| `LOG_LEVEL` | không (`info`) | fatal/error/warn/info/debug/trace/silent |
| `DATABASE_URL` | production | `infra/coolify/db-01-api-db.sh`. Preview dùng DB riêng `agentic_pm_preview` (`infra/coolify/preview-env.sh`, xem `PREVIEW-login.md`) |
| `CORS_ORIGINS` | production | `infra/coolify/api-01-env.sh` (`https://pm.<domain>`, nhiều origin cách nhau dấu phẩy) |
| `SOURCE_COMMIT` | không | Coolify tự đặt; hiện ở `/health` để kiểm đúng bản deploy |

Sai biến → app in danh sách biến sai (không in giá trị) và thoát; healthcheck fail, Coolify giữ container cũ.

## Lỗi và log
- Mọi lỗi: `{ "error": { "code", "message", "details?", "requestId" } }`. Lỗi 500 không lộ chi tiết; tra log theo `requestId`.
- Header `X-Request-Id`: gửi lên thì dùng lại (chữ, số, `.-_`, ≤ 100 ký tự), không thì API sinh UUID; luôn có trong response.
- Log JSON (pino), che `authorization`, `cookie`, `x-api-key`, `set-cookie`, và trường `password`/`token`/`secret`/`apiKey`. Không log request thành công tới `/health`.
