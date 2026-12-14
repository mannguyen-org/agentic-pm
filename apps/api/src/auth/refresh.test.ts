import { describe, expect, it } from 'vitest';
import { evaluateRefresh } from './refresh.js';

const now = new Date('2026-12-14T10:00:00Z');
const base = {
  expiresAt: new Date('2026-12-14T20:00:00Z'),
  revokedAt: null,
  rotatedAt: null,
};

describe('evaluateRefresh: xoay vòng và phát hiện dùng lại', () => {
  it('không tìm thấy → unknown', () => {
    expect(evaluateRefresh(null, now)).toBe('unknown');
  });
  it('còn hạn, chưa xoay, chưa thu hồi → ok', () => {
    expect(evaluateRefresh(base, now)).toBe('ok');
  });
  it('đã xoay mà bị dùng lại → reused (thu hồi cả họ)', () => {
    expect(evaluateRefresh({ ...base, rotatedAt: new Date('2026-12-14T09:00:00Z') }, now)).toBe(
      'reused',
    );
  });
  it('đã thu hồi → revoked', () => {
    expect(evaluateRefresh({ ...base, revokedAt: new Date('2026-12-14T09:00:00Z') }, now)).toBe(
      'revoked',
    );
  });
  it('hết hạn → expired', () => {
    expect(evaluateRefresh({ ...base, expiresAt: new Date('2026-12-14T09:59:59Z') }, now)).toBe(
      'expired',
    );
  });
});
