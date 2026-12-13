# syntax=docker/dockerfile:1.7
# Build từ thư mục gốc repo: docker build -f apps/api/Dockerfile .
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@agentic-pm/api...
RUN pnpm --filter @agentic-pm/api deploy --prod --legacy /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production PORT=3001
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
# Khởi động: có DATABASE_URL thì chạy migration trước (DB-01), lỗi migration → container không lên,
# healthcheck fail, Coolify giữ container cũ. Preview không có DATABASE_URL → bỏ qua.
# (Không dùng pre-deployment command của Coolify: lệnh đó chạy trong container CŨ.)
# Seed (idempotent): node dist/db/seed-cli.js
CMD ["sh", "-c", "{ [ -z \"$DATABASE_URL\" ] || node_modules/.bin/prisma migrate deploy; } && exec node dist/main.js"]
