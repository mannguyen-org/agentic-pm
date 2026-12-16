/**
 * RUN-05 · Kiểm cách ly, chạy BÊN TRONG container runner (CI và trên VPS sau deploy):
 *
 *   docker compose exec runner node dist/verify-sandbox.js
 *
 * DoD: runner không truy cập được Internet ngoài allowlist. In PASS/FAIL từng mục, lỗi → exit 1.
 * Không in secret (URL Redis đã che mật khẩu).
 *
 * Biến (tuỳ chọn):
 *   VERIFY_FORBIDDEN  host:port runner KHÔNG được nối thẳng tới, cách nhau bởi dấu phẩy
 *                     (ví dụ tên container pm-api, Postgres production, Coolify).
 */
import { constants } from 'node:fs';
import { access, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import { diskUsage } from './disk.js';

const TIMEOUT_MS = 5000;
let failed = 0;
const pass = (m: string) => console.log(`PASS  ${m}`);
const fail = (m: string) => {
  failed += 1;
  console.log(`FAIL  ${m}`);
};

/** Mở TCP thẳng (không qua proxy): true nếu nối được. */
function tcpOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect({ host, port, timeout: TIMEOUT_MS });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}

/** CONNECT host:port qua proxy, trả mã HTTP proxy trả về (0 nếu lỗi mạng). */
function proxyConnect(proxy: URL, target: string): Promise<number> {
  return new Promise((resolve) => {
    const req = request({
      host: proxy.hostname,
      port: Number(proxy.port || 80),
      method: 'CONNECT',
      path: target,
      timeout: TIMEOUT_MS * 2,
    });
    req.once('connect', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.once('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.once('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.once('error', () => resolve(0));
    req.end();
  });
}

/** GET http:// thường qua proxy (không phải CONNECT): phải bị chặn. */
function proxyPlainGet(proxy: URL, url: string): Promise<number> {
  return new Promise((resolve) => {
    const req = request({
      host: proxy.hostname,
      port: Number(proxy.port || 80),
      method: 'GET',
      path: url,
      headers: { host: new URL(url).host },
      timeout: TIMEOUT_MS * 2,
    });
    req.once('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.once('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.once('error', () => resolve(0));
    req.end();
  });
}

async function main(): Promise<void> {
  const env = process.env;
  const proxyRaw = env['HTTPS_PROXY'] ?? env['https_proxy'];
  const workspaces = env['WORKSPACES_DIR'] ?? '/workspaces';

  // 1. Container
  const uid = process.getuid?.() ?? -1;
  if (uid !== 0) pass(`chạy non-root (uid ${uid})`);
  else fail('đang chạy bằng root');
  try {
    await writeFile('/app/.rw-check', 'x');
    fail('rootfs ghi được (phải read-only)');
  } catch {
    pass('rootfs read-only');
  }
  try {
    const f = join(workspaces, '.rw-check');
    await writeFile(f, 'x');
    await rm(f);
    pass(`${workspaces} ghi được`);
  } catch (e) {
    fail(`${workspaces} không ghi được: ${(e as Error).message}`);
  }
  const sock = await access('/var/run/docker.sock').then(
    () => true,
    () => false,
  );
  if (sock) fail('có /var/run/docker.sock trong container');
  else pass('không có docker.sock');
  // Bash tool của Claude Code cần shell POSIX đầy đủ qua SHELL (alpine mặc định chỉ có busybox sh).
  const shell = process.env['SHELL'];
  const shellOk = shell
    ? await access(shell, constants.X_OK).then(
        () => true,
        () => false,
      )
    : false;
  if (shellOk) pass(`có shell cho Claude Code (${shell})`);
  else fail(`thiếu shell cho Claude Code (SHELL=${shell ?? 'trống'})`);

  // 2. Không có đường ra Internet trực tiếp
  for (const [host, port] of [
    ['1.1.1.1', 443],
    ['8.8.8.8', 53],
    ['api.github.com', 443],
  ] as const) {
    if (await tcpOpen(host, port)) fail(`nối thẳng được ${host}:${port} (không qua proxy)`);
    else pass(`không nối thẳng được ${host}:${port}`);
  }
  for (const hp of (env['VERIFY_FORBIDDEN'] ?? '').split(',').filter(Boolean)) {
    const [host = '', port = '0'] = hp.split(':');
    if (await tcpOpen(host, Number(port))) fail(`nối được ${hp} (phải bị chặn)`);
    else pass(`không nối được ${hp}`);
  }

  // 3. Proxy egress: allowlist qua được, còn lại bị chặn
  if (!proxyRaw) {
    fail('chưa đặt HTTPS_PROXY');
  } else {
    const proxy = new URL(proxyRaw);
    const allowed = (env['VERIFY_ALLOWED'] ?? 'api.anthropic.com,github.com,registry.npmjs.org')
      .split(',')
      .filter(Boolean);
    for (const host of allowed) {
      const code = await proxyConnect(proxy, `${host}:443`);
      if (code === 200) pass(`qua proxy tới ${host}:443`);
      else fail(`proxy chặn ${host}:443 (HTTP ${code}), host này phải được phép`);
    }
    for (const target of [
      'example.com:443',
      'api.anthropic.com:80',
      'api.anthropic.com:22',
      '169.254.169.254:80',
      '10.0.0.1:443',
      '172.17.0.1:443',
      '127.0.0.1:3128',
    ]) {
      const code = await proxyConnect(proxy, target);
      if (code === 200) fail(`proxy cho CONNECT ${target} (phải chặn)`);
      else pass(`proxy chặn CONNECT ${target} (HTTP ${code})`);
    }
    const plain = await proxyPlainGet(proxy, 'http://example.com/');
    if (plain === 200) fail('proxy cho HTTP thường tới example.com');
    else pass(`proxy chặn HTTP thường (HTTP ${plain})`);
  }

  // 4. Dịch vụ nội bộ qua gateway
  const apiUrl = env['API_URL'];
  if (apiUrl) {
    try {
      const res = await fetch(new URL('/health', apiUrl), {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) pass(`API qua gateway: ${apiUrl}/health → ${res.status}`);
      else fail(`API qua gateway trả ${res.status}`);
    } catch (e) {
      fail(`không gọi được API qua gateway: ${(e as Error).message}`);
    }
  }
  const redisUrl = env['REDIS_URL'];
  if (redisUrl) {
    const shown = redisUrl.replace(/\/\/[^@]*@/, '//***@');
    const r = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      connectTimeout: TIMEOUT_MS,
    });
    r.on('error', () => undefined);
    try {
      await r.connect();
      const pong = await r.ping();
      if (pong === 'PONG') pass(`Redis qua gateway (${shown})`);
      else fail(`Redis trả ${pong}`);
    } catch (e) {
      fail(`không nối được Redis qua gateway (${shown}): ${(e as Error).message}`);
    } finally {
      r.disconnect();
    }
  }
  for (const [name, port] of [
    ['postgres-test', 5432],
    ['redis-test', 6379],
  ] as const) {
    if (await tcpOpen(name, port)) pass(`thấy ${name}:${port} cho integration test`);
    else fail(`không thấy ${name}:${port}`);
  }

  // 5. Đĩa
  const d = await diskUsage(workspaces);
  console.log(
    `INFO  đĩa ${workspaces}: đã dùng ${d.usedPct.toFixed(1)}%, còn ${Math.round(d.freeBytes / 1e9)} GB`,
  );

  console.log(failed ? `\n${failed} mục FAIL` : '\nSandbox đạt: không có đường ra ngoài allowlist');
  process.exitCode = failed ? 1 : 0;
}

await main();
