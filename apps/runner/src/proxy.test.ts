import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { proxiedFetch } from './proxy.js';

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));

async function listen(s: Server): Promise<string> {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `127.0.0.1:${(s.address() as AddressInfo).port}`;
}

describe('proxiedFetch (RUN-05)', () => {
  it('host ngoài NO_PROXY đi qua proxy (CONNECT như Squid); host trong NO_PROXY gọi thẳng', async () => {
    const target = await listen(
      createServer((req, res) => res.end(`target ${req.method} ${req.url}`)),
    );
    const connects: string[] = [];
    // Proxy giả: ghi lại đích CONNECT rồi nối tunnel tới target.
    const proxy = createServer();
    proxy.on('connect', (req, sock) => {
      connects.push(req.url ?? '');
      const [host, port] = target.split(':');
      const up = connect(Number(port), host, () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        up.pipe(sock).pipe(up);
      });
    });
    const proxyAddr = await listen(proxy);

    const f = proxiedFetch({ proxy: `http://${proxyAddr}`, noProxy: '127.0.0.1' });
    const viaProxy = await f('http://s3.example.test/b/a.md', {
      method: 'PUT',
      headers: { 'content-type': 'text/markdown' },
      body: new Uint8Array(Buffer.from('x')),
    });
    expect(await viaProxy.text()).toBe('target PUT /b/a.md');
    expect(connects).toEqual(['s3.example.test:80']);

    const direct = await f(`http://${target}/health`);
    expect(await direct.text()).toBe('target GET /health');
    expect(connects).toHaveLength(1);
  });
});
