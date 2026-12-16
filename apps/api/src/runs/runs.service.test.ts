/** Nhánh khó tạo trong e2e: Redis publish lỗi, ping giữ kết nối SSE, lỗi DB giữa lúc phát lại. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReviewsService } from '../reviews/reviews.service.js';
import { RunsService, type SseFrame } from './runs.service.js';

const RUN = { id: 'r1', taskId: 't1', endedAt: null, cancelRequestedAt: null };

function service(findMany: () => Promise<unknown[]>) {
  const prisma = {
    client: {
      agentRun: { findUnique: () => Promise.resolve(RUN) },
      runEvent: { findMany },
    },
  } as unknown as PrismaService;
  const s = new RunsService(
    { queue: { prefix: 'apm' } } as unknown as AppConfig,
    prisma,
    {} as ReviewsService,
    null,
  );
  // Giả lập đã kết nối Redis.
  Object.assign(s, {
    sub: {},
    pub: { publish: () => Promise.reject(new Error('Redis mất kết nối')) },
  });
  return s;
}

afterEach(() => vi.useRealTimers());

describe('RunsService (RUN-03)', () => {
  it('publish lỗi chỉ ghi log, không làm hỏng request', async () => {
    const s = service(() => Promise.resolve([]));
    await expect(
      (s as unknown as { publish: (c: string, m: unknown) => Promise<void> }).publish('c', {}),
    ).resolves.toBeUndefined();
  });

  it('SSE gửi ping định kỳ để proxy không cắt kết nối; dừng thì thôi', async () => {
    vi.useFakeTimers();
    const s = service(() => Promise.resolve([]));
    const frames: SseFrame[] = [];
    const stop = (await s.stream('r1', null))(
      (f) => frames.push(f),
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(25_000);
    expect(frames).toEqual([{ event: 'ping', data: {} }]);
    stop();
    stop();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(frames).toHaveLength(1);
  });

  it('lỗi DB khi phát lại → đóng stream', async () => {
    const s = service(() => Promise.reject(new Error('db down')));
    let ended = false;
    (await s.stream('r1', 3))(
      () => undefined,
      () => {
        ended = true;
      },
    );
    await vi.waitFor(() => expect(ended).toBe(true));
  });

  it('event tới trong lúc đang phát lại → giữ lại, gửi sau phần cũ, không trùng', async () => {
    const gate: { release?: (rows: unknown[]) => void } = {};
    const s = service(() => new Promise((r) => (gate.release = r)));
    const frames: SseFrame[] = [];
    (await s.stream('r1', null))(
      (f) => frames.push(f),
      () => undefined,
    );
    const live = (s as unknown as { live: { emit: (c: string, m: string) => void } }).live;
    const ev = (seq: number) => ({
      seq,
      at: '2026-12-15T10:00:00.000Z',
      kind: 'text',
      text: `e${seq}`,
    });
    live.emit('apm:run-events:r1', JSON.stringify({ type: 'event', event: ev(1) }));
    live.emit('apm:run-events:r1', JSON.stringify({ type: 'event', event: ev(2) }));
    await vi.waitFor(() => expect(gate.release).toBeDefined());
    gate.release?.([
      { ...ev(0), at: new Date(ev(0).at) },
      { ...ev(1), at: new Date(ev(1).at) },
    ]);
    await vi.waitFor(() => expect(frames.map((f) => f.id)).toEqual(['0', '1', '2']));
  });

  it.skipIf(!process.env['REDIS_URL'])('kết nối Redis thật; lỗi Redis chỉ ghi log', async () => {
    const prisma = { client: {} } as unknown as PrismaService;
    const s = new RunsService(
      { queue: { prefix: 'apm-unit', redisUrl: process.env['REDIS_URL'] } } as unknown as AppConfig,
      prisma,
      {} as ReviewsService,
      null,
    );
    await s.onModuleInit();
    const conn = s as unknown as { pub: { emit: (e: string, x: Error) => void } };
    expect(() => conn.pub.emit('error', new Error('mất kết nối'))).not.toThrow();
    s.onModuleDestroy();
  });

  it('người xem ngắt trong lúc đang phát lại → không gửi gì nữa', async () => {
    const gate: { release?: (rows: unknown[]) => void } = {};
    const s = service(() => new Promise((r) => (gate.release = r)));
    const frames: SseFrame[] = [];
    const stop = (await s.stream('r1', null))(
      (f) => frames.push(f),
      () => undefined,
    );
    await vi.waitFor(() => expect(gate.release).toBeDefined());
    stop();
    gate.release?.([{ seq: 0, at: new Date(), kind: 'text', text: 'x' }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(frames).toEqual([]);
  });
});
