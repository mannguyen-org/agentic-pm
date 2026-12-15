# syntax=docker/dockerfile:1.7
# Build từ thư mục gốc repo: docker build -f apps/runner/Dockerfile .
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@agentic-pm/runner...
RUN pnpm --filter @agentic-pm/runner deploy --prod --legacy /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production WORKSPACES_DIR=/workspaces
# git cho clone/push (RUN-02). Không cài docker, không mount docker.sock.
RUN apk add --no-cache git && install -d -o node -g node /workspaces
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
CMD ["node", "dist/main.js"]
