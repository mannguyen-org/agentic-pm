import { describe, expect, it } from 'vitest';
import { isTaskState, TASK_STATES } from './index.js';

describe('task-state (khung INF-02)', () => {
  it('nhận diện trạng thái hợp lệ', () => {
    for (const s of TASK_STATES) expect(isTaskState(s)).toBe(true);
  });

  it('từ chối giá trị không hợp lệ', () => {
    expect(isTaskState('unknown')).toBe(false);
    expect(isTaskState(1)).toBe(false);
  });
});
