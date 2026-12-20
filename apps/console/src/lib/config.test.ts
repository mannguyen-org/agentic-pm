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
});
