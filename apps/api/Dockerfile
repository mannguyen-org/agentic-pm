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
# Migration chạy ở pre-deployment command của Coolify: node_modules/.bin/prisma migrate deploy
# Seed (idempotent): node dist/db/seed-cli.js
CMD ["node", "dist/main.js"]
