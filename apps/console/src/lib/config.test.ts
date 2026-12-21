import { describe, expect, it } from 'vitest';
import { apiBaseUrl } from './config';

describe('apiBaseUrl', () => {
  it('dùng API_PUBLIC_URL và bỏ / ở cuối', () => {
    expect(apiBaseUrl({ API_PUBLIC_URL: 'https://api-pm.example.com/' })).toBe(
      'https://api-pm.example.com',
    );
  });
  it('dev không cấu hình → API local cổng 3001', () => {
    expect(apiBaseUrl({ NODE_ENV: 'development' })).toBe('http://localhost:3001');
  });
  it('production thiếu biến → lỗi rõ ràng', () => {
    expect(() => apiBaseUrl({ NODE_ENV: 'production' })).toThrow(/API_PUBLIC_URL/);
  });
  it('không phải http(s) → lỗi', () => {
    expect(() => apiBaseUrl({ API_PUBLIC_URL: 'javascript:alert(1)' })).toThrow(/API_PUBLIC_URL/);
  });
  describe('preview theo PR: {pr} lấy từ tên miền của console', () => {
    const env = { NODE_ENV: 'production', API_PUBLIC_URL: 'https://api-pm-pr-{pr}.example.com' };
    it('điền số PR', () => {
      expect(apiBaseUrl(env, 'pm-pr-37.example.com')).toBe('https://api-pm-pr-37.example.com');
      expect(apiBaseUrl(env, 'pm-pr-5.example.com:443')).toBe('https://api-pm-pr-5.example.com');
    });
    it('không có số PR trong tên miền → lỗi rõ ràng', () => {
      expect(() => apiBaseUrl(env, 'pm.example.com')).toThrow(/API_PUBLIC_URL/);
      expect(() => apiBaseUrl(env, null)).toThrow(/API_PUBLIC_URL/);
      expect(() => apiBaseUrl(env, 'pm-pr-1x.example.com')).toThrow(/API_PUBLIC_URL/);
    });
    it('URL không có {pr} thì bỏ qua tên miền (production)', () => {
      expect(
        apiBaseUrl({ API_PUBLIC_URL: 'https://api-pm.example.com' }, 'pm-pr-37.example.com'),
      ).toBe('https://api-pm.example.com');
    });
  });
});
