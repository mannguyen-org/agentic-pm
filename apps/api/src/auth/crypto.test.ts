import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  isServiceToken,
  newRefreshToken,
  newServiceToken,
  sha256Hex,
} from './crypto.js';

const key = randomBytes(32).toString('base64');

describe('mã hoá TOTP secret (AES-256-GCM)', () => {
  it('mã hoá rồi giải mã ra đúng, mỗi lần một IV khác nhau', () => {
    const a = encryptSecret('JBSWY3DPEHPK3PXP', key);
    const b = encryptSecret('JBSWY3DPEHPK3PXP', key);
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(a, key)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('sai khoá hoặc dữ liệu bị sửa → lỗi', () => {
    const enc = encryptSecret('abc', key);
    expect(() => decryptSecret(enc, randomBytes(32).toString('base64'))).toThrow();
    // Đổi 1 trong 2 ký tự cuối sang ký tự KHÁC nó (luôn khác bản gốc).
    for (const pos of [enc.length - 1, enc.length - 2]) {
      const ch = enc[pos] === 'A' ? 'B' : 'A';
      const tampered = enc.slice(0, pos) + ch + enc.slice(pos + 1);
      expect(tampered).not.toBe(enc);
      expect(() => decryptSecret(tampered, key)).toThrow();
    }
  });

  it('khoá phải đúng 32 byte', () => {
    expect(() => encryptSecret('x', randomBytes(16).toString('base64'))).toThrow(/32/);
  });
});

describe('token', () => {
  it('service token dạng apm_…, hash sha256 ổn định', () => {
    const { token, hash } = newServiceToken();
    expect(token).toMatch(/^apm_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(sha256Hex(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(isServiceToken(token)).toBe(true);
    expect(isServiceToken('eyJhbGciOi.x.y')).toBe(false);
  });

  it('refresh token ngẫu nhiên, không trùng', () => {
    const a = newRefreshToken();
    const b = newRefreshToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(sha256Hex(a.token));
  });
});
