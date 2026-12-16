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
# RUN-03: ghim phiên bản Claude Code, nâng có chủ đích (runner không tự cập nhật).
# `claude --version` lúc build: image hỏng (thiếu thư viện trên alpine) thì CI đỏ ngay.
ARG CLAUDE_CODE_VERSION=2.1.347
ENV NODE_ENV=production WORKSPACES_DIR=/workspaces DISABLE_AUTOUPDATER=1 SHELL=/bin/bash
# git cho clone/push (RUN-02), Claude Code headless (RUN-03), bash cho Bash tool của Claude Code
# (RUN-05: alpine chỉ có busybox sh). Không cài docker, không mount docker.sock.
RUN apk add --no-cache git bash \
  && npm install -g --omit=dev "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
  && claude --version \
  && npm cache clean --force \
  && install -d -o node -g node /workspaces
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
CMD ["node", "dist/main.js"]
