import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { createCancelWatcher } from './cancel.js';

const url = process.env['REDIS_URL'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)('cancel watcher qua Redis pub/sub (RUN-03, 4a)', () => {
  const pub = new Redis(url ?? '');
  const channel = `apm-cancel-${Date.now()}:run-cancel`;
  afterAll(() => pub.disconnect());

  it('chỉ gọi callback của đúng run; bỏ theo dõi thì thôi; message hỏng bị bỏ qua', async () => {
    const w = await createCancelWatcher({ redisUrl: url ?? '', channel, log: () => undefined });
    const hits: string[] = [];
    const off = w.watch('run-a', () => hits.push('a'));
    w.watch('run-b', () => hits.push('b'));
    await pub.publish(channel, 'không phải json');
    await pub.publish(channel, JSON.stringify({ runId: 'run-a', taskId: 't' }));
    await pub.publish(channel, JSON.stringify({ runId: 'run-x' }));
    for (let i = 0; i < 50 && hits.length === 0; i++) await sleep(20);
    expect(hits).toEqual(['a']);
    off();
    await pub.publish(channel, JSON.stringify({ runId: 'run-a' }));
    await pub.publish(channel, JSON.stringify({ runId: 'run-b' }));
    for (let i = 0; i < 50 && hits.length < 2; i++) await sleep(20);
    expect(hits).toEqual(['a', 'b']);
    await w.close();
  });
});
