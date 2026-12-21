import { describe, expect, it } from 'vitest';
import { corsOriginMatchers, isCorsOriginEntry } from './cors.js';

const allowed = (list: string[], origin: string) =>
  corsOriginMatchers(list).some((m) => (typeof m === 'string' ? m === origin : m.test(origin)));

describe('CORS cho preview theo PR', () => {
  const list = ['https://pm.example.com', 'https://pm-pr-*.example.com'];

  it('origin production vẫn được phép', () => {
    expect(allowed(list, 'https://pm.example.com')).toBe(true);
  });
  it('* chỉ khớp số PR', () => {
    expect(allowed(list, 'https://pm-pr-37.example.com')).toBe(true);
    expect(allowed(list, 'https://pm-pr-abc.example.com')).toBe(false);
    expect(allowed(list, 'https://pm-pr-.example.com')).toBe(false);
  });
  it('khớp nguyên chuỗi, không lọt tên miền khác', () => {
    expect(allowed(list, 'https://pm-pr-37.example.com.evil.io')).toBe(false);
    expect(allowed(list, 'https://xpm-pr-37.example.com')).toBe(false);
    expect(allowed(list, 'http://pm-pr-37.example.com')).toBe(false);
    expect(allowed(list, 'https://pm-pr-37xexample.com')).toBe(false);
  });
  it('kiểm tra dạng của từng mục', () => {
    expect(isCorsOriginEntry('https://pm.example.com')).toBe(true);
    expect(isCorsOriginEntry('https://pm-pr-*.example.com')).toBe(true);
    expect(isCorsOriginEntry('*')).toBe(false);
    expect(isCorsOriginEntry('https://*')).toBe(false);
    expect(isCorsOriginEntry('https://*.*.example.com')).toBe(false);
    expect(isCorsOriginEntry('https://pm.example.com/*')).toBe(false);
    expect(isCorsOriginEntry('pm.example.com')).toBe(false);
  });
});
