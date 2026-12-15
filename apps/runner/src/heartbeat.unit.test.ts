import { describe, expect, it } from 'vitest';
import { createHeartbeat } from './heartbeat.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('heartbeat (không cần Redis)', () => {
  it('Redis lỗi giữa chừng không làm sập runner; dùng chu kỳ/TTL mặc định khi không truyền', async () => {
    const calls: unknown[][] = [];
    let n = 0;
    const redis = {
      set: (...a: unknown[]) => {
        calls.push(a);
        return n++ === 0 ? Promise.resolve('OK' as const) : Promise.reject(new Error('down'));
      },
      del: () => Promise.resolve(1),
    };
    const hb = createHeartbeat({
      redis: redis as never,
      prefix: 'p',
      runnerId: 'r',
      intervalMs: 10,
    });
    await hb.start();
    expect(calls[0]).toEqual(['p:runner:r', expect.any(String), 'EX', 90]);
    await sleep(40);
    await hb.stop();
    expect(calls.length).toBeGreaterThan(1);
  });

  it('stop() trước start() không lỗi', async () => {
    const hb = createHeartbeat({
      redis: { set: () => Promise.resolve('OK'), del: () => Promise.resolve(0) } as never,
      prefix: 'p',
      runnerId: 'r',
    });
    await expect(hb.stop()).resolves.toBeUndefined();
  });
});
