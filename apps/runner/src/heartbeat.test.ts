import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { createHeartbeat } from './heartbeat.js';

const url = process.env['REDIS_URL'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)('heartbeat Redis (RUN-02)', () => {
  const redis = new Redis(url ?? '');
  const prefix = `apm-hb-${Date.now()}`;
  afterAll(() => redis.disconnect());

  it('ghi runner + run hiện tại có TTL, làm mới theo chu kỳ, xoá khi dừng', async () => {
    const hb = createHeartbeat({ redis, prefix, runnerId: 'r1', intervalMs: 50, ttlS: 2 });
    await hb.start();
    expect(JSON.parse((await redis.get(`${prefix}:runner:r1`)) ?? '{}')).toMatchObject({
      runnerId: 'r1',
      taskId: null,
    });
    expect(await redis.ttl(`${prefix}:runner:r1`)).toBeGreaterThan(0);

    hb.setRun('task-1');
    await sleep(120);
    expect(await redis.get(`${prefix}:run:task-1`)).toBe('r1');
    expect(await redis.ttl(`${prefix}:run:task-1`)).toBeGreaterThan(0);
    expect(JSON.parse((await redis.get(`${prefix}:runner:r1`)) ?? '{}').taskId).toBe('task-1');

    hb.setRun(null);
    await sleep(120);
    expect(await redis.get(`${prefix}:run:task-1`)).toBeNull();

    await hb.stop();
    expect(await redis.get(`${prefix}:runner:r1`)).toBeNull();
  });
});
