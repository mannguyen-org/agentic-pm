import { describe, expect, it } from 'vitest';
import { describeRunner } from './main.js';

describe('runner skeleton', () => {
  it('dùng được package shared', () => {
    expect(describeRunner()).toContain('runner skeleton');
  });
});
