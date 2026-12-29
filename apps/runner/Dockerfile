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
# SKL-05: mmdc render sơ đồ Mermaid bằng Chromium hệ thống (không tải Chrome của puppeteer).
# Chromium chạy --no-sandbox vì container không root, không có user namespace; nó chỉ render
# file Mermaid cục bộ, mạng ra ngoài vẫn qua egress allowlist (RUN-05).
# SKL-06: Tailwind CLI build CSS cho mock UI không cần mạng (CDN bị egress allowlist chặn);
# playwright-core (dependency của runner) chụp mock bằng cùng Chromium đó.
ARG MERMAID_CLI_VERSION=11.17.1
ARG TAILWIND_CLI_VERSION=4.3.5
ENV PUPPETEER_SKIP_DOWNLOAD=1 CHROMIUM_PATH=/usr/bin/chromium-browser \
  TAILWIND_NODE_PATH=/usr/local/lib/node_modules/@tailwindcss/cli/node_modules
RUN apk add --no-cache git bash chromium ttf-dejavu \
  && npm install -g --omit=dev "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
    "@mermaid-js/mermaid-cli@${MERMAID_CLI_VERSION}" "@tailwindcss/cli@${TAILWIND_CLI_VERSION}" \
  && claude --version \
  && tailwindcss --help > /dev/null \
  && install -d /opt/mmdc \
  && printf '%s' '{"executablePath":"/usr/bin/chromium-browser","args":["--no-sandbox","--disable-gpu","--disable-dev-shm-usage"]}' > /opt/mmdc/puppeteer.json \
  && printf 'flowchart LR\n  A[Khách] --> B[API]\n' > /tmp/smoke.mmd \
  && mmdc -q -p /opt/mmdc/puppeteer.json -i /tmp/smoke.mmd -o /tmp/smoke.svg \
  && rm -rf /tmp/smoke.* /root/.cache \
  && npm cache clean --force \
  && install -d -o node -g node /workspaces
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
# SKL-06: chụp thử một mock lúc build (Tailwind + Playwright + Chromium); hỏng thì CI đỏ.
RUN set -e; d=/tmp/smoke-mock; mkdir -p $d/docs/01-kickoff/stories $d/design/mockups/assets \
  && printf '@must\nFeature: A\n  Scenario: s\n    Given a\n    When b\n    Then c\n' > $d/docs/01-kickoff/stories/a.feature \
  && printf '@import "tailwindcss";\n' > $d/design/mockups/assets/tailwind.css \
  && printf '<meta name="story" content="a.feature"><link rel="stylesheet" href="assets/app.css"><h1 class="text-3xl">Xin chào</h1>\n' > $d/design/mockups/a.html \
  && node dist/mock-cli.js $d > /tmp/smoke-mock.json \
  && node -e 'const c=require("/tmp/smoke-mock.json"); if (c.shotsOk!==2||c.storiesCovered!==1||c.warnings.length) { console.error(JSON.stringify(c)); process.exit(1) }' \
  && test -s $d/design/mockups/assets/app.css && test -s $d/design/mockups/screenshots/a-mobile.png \
  && rm -rf $d /tmp/smoke-mock.json /home/node/.cache
CMD ["node", "dist/main.js"]
