/**
 * REP-01 · infra/hermes/fetch_report.py: script Hermes chạy lúc 18:00 (`--no-agent --script`).
 * stdout = tin Telegram gửi nguyên văn; lỗi thì thoát ≠ 0 để Hermes báo lỗi.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../../../../infra/hermes/fetch_report.py');
const hasPython = spawnSync('python3', ['--version']).status === 0;

describe.skipIf(!hasPython)('REP-01 · fetch_report.py', () => {
  let server: Server;
  let base = '';
  const seen: Array<{ url: string; auth: string | undefined; ua: string | undefined }> = [];
  let status = 200;
  let body: unknown = { text: '📊 Báo cáo tiến độ · 01/12/2026\n\n🟢 CRM · P3 Implement · 58%' };

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({
        url: req.url ?? '',
        auth: req.headers.authorization,
        ua: req.headers['user-agent'],
      });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  /** Chạy bất đồng bộ: spawnSync sẽ chặn event loop, server giả không trả lời được. */
  const run = (env: Record<string, string>) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
      const child = spawn('python3', [SCRIPT], {
        env: { PATH: process.env['PATH'] ?? '', ...env },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
      child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
      child.on('close', (status) => done({ status, stdout, stderr }));
    });

  it('in nguyên văn `text` của /reports/daily, gửi Bearer token reporter', async () => {
    const r = await run({ PM_API: `${base}/`, PM_REPORT_TOKEN: 'tok-123' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('📊 Báo cáo tiến độ · 01/12/2026\n\n🟢 CRM · P3 Implement · 58%\n');
    expect(seen.at(-1)).toMatchObject({ url: '/reports/daily', auth: 'Bearer tok-123' });
    // Cloudflare chặn UA mặc định "Python-urllib/x" (lỗi 1010, HTTP 403)
    expect(seen.at(-1)?.ua).toMatch(/^agentic-pm-hermes\//);
  });

  it('môi trường script bị Hermes lọc: đọc biến từ file env (chmod 600) nếu thiếu', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rep01-'));
    const file = join(dir, 'pm-report.env');
    writeFileSync(file, `# REP-01\nPM_API=${base}\nPM_REPORT_TOKEN="tok-file"\n`, { mode: 0o600 });
    const r = await run({ PM_REPORT_ENV_FILE: file });
    expect(r.status).toBe(0);
    expect(seen.at(-1)?.auth).toBe('Bearer tok-file');
  });

  it('API lỗi, thiếu cấu hình hoặc JSON sai → thoát 1, không in gì ra stdout, không lộ token', async () => {
    status = 403;
    let r = await run({ PM_API: base, PM_REPORT_TOKEN: 'tok-secret' });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('HTTP 403');
    expect(r.stderr).not.toContain('tok-secret');

    status = 200;
    body = '{"date":"x"}';
    r = await run({ PM_API: base, PM_REPORT_TOKEN: 't' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('text');

    r = await run({ PM_REPORT_ENV_FILE: '/khong/co/file' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('PM_API');
  });
});
