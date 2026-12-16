import { spawn } from 'node:child_process';
import type { ClaudeAuth } from './config.js';

/** Biến môi trường được chuyển cho Claude: chỉ những gì cần để chạy, không secret của runner. */
const PASS_ENV = [
  'PATH',
  'HOME',
  // Bash tool của Claude Code cần SHELL (image đặt /bin/bash, RUN-05).
  'SHELL',
  'LANG',
  'LC_ALL',
  'TZ',
  'TMPDIR',
  'NODE_EXTRA_CA_CERTS',
  // RUN-05: mọi kết nối ra ngoài đi qua proxy egress (allowlist); DB/Redis test chỉ trong sandbox.
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'TEST_DATABASE_URL',
  'TEST_REDIS_URL',
];

export function claudeEnv(
  auth: ClaudeAuth,
  base: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) {
    const v = base[k];
    if (v) env[k] = v;
  }
  env[auth.kind === 'oauth' ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'ANTHROPIC_API_KEY'] = auth.value;
  // Runner tự quản lý phiên bản; không tự cập nhật, không gửi telemetry phụ.
  env['DISABLE_AUTOUPDATER'] = '1';
  env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] = '1';
  return env;
}

export interface ClaudeProcessResult {
  code: number | null;
  signal: string | null;
  /** Đuôi stderr (tối đa 4 KB). */
  stderr: string;
  /** Lý do runner dừng tiến trình (timeout, cancelled, budget_exceeded…), null nếu tự kết thúc. */
  killedBy: string | null;
}

const STDERR_TAIL = 4096;

/**
 * Chạy `claude` headless: prompt qua stdin, đọc stdout từng dòng.
 * Dừng: SIGTERM, quá `killGraceMs` vẫn chưa thoát thì SIGKILL.
 */
export function runClaude(o: {
  bin: string;
  args: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  killGraceMs?: number | undefined;
  onLine: (line: string) => void;
}): { done: Promise<ClaudeProcessResult>; kill: (reason: string) => void } {
  const child = spawn(o.bin, o.args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let killedBy: string | null = null;
  let exited = false;
  let graceTimer: NodeJS.Timeout | null = null;

  const kill = (reason: string) => {
    if (exited || killedBy) return;
    killedBy = reason;
    child.kill('SIGTERM');
    graceTimer = setTimeout(() => child.kill('SIGKILL'), o.killGraceMs ?? 10_000);
  };
  const timer = setTimeout(() => kill('timeout'), o.timeoutMs);

  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      o.onLine(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL);
  });
  // Claude đóng stdin sớm hoặc không đọc (EPIPE): không phải lỗi của runner.
  child.stdin.on('error', () => undefined);
  child.stdin.end(o.stdin);

  const done = new Promise<ClaudeProcessResult>((resolve, reject) => {
    child.on('error', (err) => {
      exited = true;
      clearTimeout(timer);
      reject(new Error(`Không chạy được ${o.bin}: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      exited = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (buf) o.onLine(buf);
      resolve({ code, signal, stderr, killedBy });
    });
  });
  return { done, kill };
}
