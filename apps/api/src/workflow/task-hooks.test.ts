import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TaskHooks } from './task-hooks.js';

describe('TaskHooks', () => {
  it('gọi lần lượt mọi listener; listener lỗi chỉ ghi log, listener sau vẫn chạy', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const hooks = new TaskHooks();
    const seen: string[] = [];
    hooks.on(() => Promise.reject(new Error('hỏng')));
    hooks.on((e) => {
      seen.push(`${e.taskId}:${e.event}:${e.to}`);
      return Promise.resolve();
    });
    await hooks.emit({ taskId: 't1', event: 'complete', to: 'awaiting_review' });
    expect(seen).toEqual(['t1:complete:awaiting_review']);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/complete của task t1: Error: hỏng/));
    log.mockRestore();
  });
});
