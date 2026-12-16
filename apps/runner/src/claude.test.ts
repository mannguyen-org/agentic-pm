import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeEnv, runClaude } from './claude.js';

const node = process.execPath;
const script = (code: string) => ['-e', code];

describe('claudeEnv (2c): chỉ truyền đúng 1 loại xác thực, không lộ secret của runner', () => {
  it('oauth → CLAUDE_CODE_OAUTH_TOKEN; api_key → ANTHROPIC_API_KEY; bỏ biến khác', () => {
    const base = {
      PATH: '/bin',
      HOME: '/home/node',
      RUNNER_TOKEN: 'x',
      REDIS_URL: 'r',
      LANG: 'C.UTF-8',
    };
    const a = claudeEnv({ kind: 'oauth', value: 'o1' }, base);
    expect(a).toMatchObject({
      PATH: '/bin',
      HOME: '/home/node',
      LANG: 'C.UTF-8',
      CLAUDE_CODE_OAUTH_TOKEN: 'o1',
    });
    expect(a).not.toHaveProperty('RUNNER_TOKEN');
    expect(a).not.toHaveProperty('REDIS_URL');
    expect(a).not.toHaveProperty('ANTHROPIC_API_KEY');
    const b = claudeEnv({ kind: 'api_key', value: 'k1' }, { PATH: '/bin' });
    expect(b).toMatchObject({ ANTHROPIC_API_KEY: 'k1' });
    expect(b).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    expect(b).not.toHaveProperty('HOME');
  });

  it('RUN-05: truyền proxy egress và DB/Redis test (không phải secret) cho agent', () => {
    const env = claudeEnv(
      { kind: 'oauth', value: 'o1' },
      {
        PATH: '/bin',
        SHELL: '/bin/bash',
        HTTPS_PROXY: 'http://egress:3128',
        HTTP_PROXY: 'http://egress:3128',
        NO_PROXY: 'gateway,postgres-test,redis-test',
        https_proxy: 'http://egress:3128',
        no_proxy: 'gateway',
        TEST_DATABASE_URL: 'postgresql://test:test@postgres-test:5432/test',
        TEST_REDIS_URL: 'redis://redis-test:6379',
        REDIS_URL: 'redis://gateway:6379',
        API_URL: 'http://gateway:3001',
      },
    );
    expect(env).toMatchObject({
      // Bash tool của Claude Code cần SHELL (image alpine không có sẵn).
      SHELL: '/bin/bash',
      HTTPS_PROXY: 'http://egress:3128',
      HTTP_PROXY: 'http://egress:3128',
      NO_PROXY: 'gateway,postgres-test,redis-test',
      https_proxy: 'http://egress:3128',
      no_proxy: 'gateway',
      TEST_DATABASE_URL: 'postgresql://test:test@postgres-test:5432/test',
      TEST_REDIS_URL: 'redis://redis-test:6379',
    });
    expect(env).not.toHaveProperty('REDIS_URL');
    expect(env).not.toHaveProperty('API_URL');
  });
});

describe('runClaude: tiến trình con, đọc từng dòng, timeout, kill', () => {
  it('gửi stdin, nhận từng dòng stdout (kể cả dòng cuối không có \\n), exit code', async () => {
    const lines: string[] = [];
    const p = runClaude({
      bin: node,
      args: script(
        'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write("a\\n"+s.toUpperCase()+"\\nc");process.stderr.write("warn");})',
      ),
      stdin: 'xin chào',
      cwd: process.cwd(),
      env: { PATH: process.env['PATH'] ?? '' },
      timeoutMs: 5000,
      onLine: (l) => lines.push(l),
    });
    const r = await p.done;
    expect(lines).toEqual(['a', 'XIN CHÀO', 'c']);
    expect(r).toMatchObject({ code: 0, killedBy: null, stderr: 'warn' });
  });

  it('quá thời gian → SIGTERM, killedBy timeout', async () => {
    const r = await runClaude({
      bin: node,
      args: script('setTimeout(()=>{},60000)'),
      stdin: '',
      cwd: process.cwd(),
      env: {},
      timeoutMs: 100,
      onLine: () => undefined,
    }).done;
    expect(r.killedBy).toBe('timeout');
    expect(r.signal).toBe('SIGTERM');
  });

  it('không chịu dừng sau SIGTERM → SIGKILL sau thời gian chờ', async () => {
    const p = runClaude({
      bin: node,
      args: script('process.on("SIGTERM",()=>{});console.log("ready");setTimeout(()=>{},60000)'),
      stdin: '',
      cwd: process.cwd(),
      env: {},
      timeoutMs: 60_000,
      killGraceMs: 100,
      onLine: (l) => {
        if (l === 'ready') p.kill('cancelled');
      },
    });
    const r = await p.done;
    expect(r).toMatchObject({ killedBy: 'cancelled', signal: 'SIGKILL' });
    p.kill('again'); // gọi lại sau khi đã dừng: không lỗi, không đổi lý do
  });

  it('không chạy được (bin không tồn tại) → lỗi', async () => {
    await expect(
      runClaude({
        bin: join(process.cwd(), 'khong-co-claude'),
        args: [],
        stdin: '',
        cwd: process.cwd(),
        env: {},
        timeoutMs: 1000,
        onLine: () => undefined,
      }).done,
    ).rejects.toThrow(/khong-co-claude|ENOENT/);
  });

  it('stderr dài chỉ giữ phần đuôi', async () => {
    const r = await runClaude({
      bin: node,
      args: script('process.stderr.write("x".repeat(20000)+"END");process.exit(3)'),
      stdin: '',
      cwd: process.cwd(),
      env: {},
      timeoutMs: 5000,
      onLine: () => undefined,
    }).done;
    expect(r.code).toBe(3);
    expect(r.stderr.length).toBeLessThanOrEqual(4096);
    expect(r.stderr.endsWith('END')).toBe(true);
  });

  it('Claude đóng stdin sớm (EPIPE) → không lỗi', async () => {
    const r = await runClaude({
      bin: node,
      args: script('process.stdin.destroy();setTimeout(()=>{},100)'),
      stdin: 'x'.repeat(5_000_000),
      cwd: process.cwd(),
      env: {},
      timeoutMs: 5000,
      onLine: () => undefined,
    }).done;
    expect(r.code).toBe(0);
  });
});
