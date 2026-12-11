import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('trả về status ok', () => {
    expect(new HealthController().check()).toEqual({ status: 'ok', taskStates: 9 });
  });
});
