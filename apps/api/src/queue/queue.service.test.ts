/** Phần không dựng được trong e2e: dispatch hẹn giờ (sau backoff) gặp lỗi thì chỉ ghi log. */
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config/config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReviewsService } from '../reviews/reviews.service.js';
import type { TasksService } from '../tasks/tasks.service.js';
import { TaskHooks } from '../workflow/task-hooks.js';
import { QueueService } from './queue.service.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('QueueService · dispatch hẹn giờ', () => {
  it('đến giờ task retry hết backoff → dispatch; lỗi thì ghi log, không văng', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const config = loadConfig({
      JWT_SECRET: 'x'.repeat(32),
      AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      REDIS_URL: 'redis://localhost:1',
    });
    const db = {
      task: { findFirst: () => Promise.resolve({ notBefore: new Date(Date.now() + 5) }) },
      $transaction: () => Promise.reject(new Error('DB mất kết nối')),
    };
    const svc = new QueueService(
      config,
      { client: db } as unknown as PrismaService,
      {} as TasksService,
      {} as ReviewsService,
      new TaskHooks(),
    );
    // Giả như onModuleInit đã dựng queue
    Object.assign(svc, {
      queue: { close: () => Promise.resolve(), setGlobalConcurrency: () => Promise.resolve(4) },
    });
    const internals = svc as unknown as { scheduleWake(d: unknown): Promise<void> };
    await internals.scheduleWake(db);
    await sleep(50);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/dispatch hẹn giờ: Error: DB mất kết nối/),
    );
    await svc.onModuleDestroy();
    log.mockRestore();
  });
});
