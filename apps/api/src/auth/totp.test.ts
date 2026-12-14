import { generateSecret, generateSync } from 'otplib';
import { describe, expect, it } from 'vitest';
import { verifyTotp } from './totp.js';

const secret = generateSecret();
const T = 1_800_000_000; // giây, giữa một chu kỳ 30s
const codeAt = (epoch: number) => generateSync({ secret, epoch });

describe('verifyTotp: lệch ±30s, chống dùng lại mã', () => {
  it('mã hiện tại hợp lệ, trả time step', () => {
    const r = verifyTotp(secret, codeAt(T), null, T);
    expect(r.ok).toBe(true);
    expect(r.step).toBe(Math.floor(T / 30));
  });

  it('chấp nhận mã của chu kỳ trước (đồng hồ lệch)', () => {
    expect(verifyTotp(secret, codeAt(T - 30), null, T).ok).toBe(true);
  });

  it('từ chối mã quá cũ', () => {
    expect(verifyTotp(secret, codeAt(T - 120), null, T).ok).toBe(false);
  });

  it('từ chối mã đã dùng (step ≤ lần dùng trước)', () => {
    const first = verifyTotp(secret, codeAt(T), null, T);
    expect(verifyTotp(secret, codeAt(T), first.step, T).ok).toBe(false);
  });

  it('từ chối mã sai định dạng', () => {
    expect(verifyTotp(secret, '12ab56', null, T).ok).toBe(false);
    expect(verifyTotp(secret, '', null, T).ok).toBe(false);
  });
});
