import { describe, expect, it } from 'vitest';
import { APP_NAME, taskStateCount } from './app-info';

describe('console app-info', () => {
  it('đọc được hằng số từ shared', () => {
    expect(APP_NAME).toBe('Agentic PM Studio');
    expect(taskStateCount()).toBe(9);
  });
});
