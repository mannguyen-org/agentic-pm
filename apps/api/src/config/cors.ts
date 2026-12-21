/**
 * CORS_ORIGINS: origin đầy đủ (https://pm.<domain>) hoặc mẫu cho preview theo PR
 * (https://pm-pr-*.<domain>). `*` chỉ khớp số (số PR), một lần, trong phần tên miền,
 * và phải có tên miền gốc phía sau. So khớp nguyên chuỗi origin.
 */
const PATTERN = /^https?:\/\/[a-z0-9-]*\*[a-z0-9-]*(\.[a-z0-9-]+){2,}$/;

function isUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && s === u.origin;
  } catch {
    return false;
  }
}

export function isCorsOriginEntry(entry: string): boolean {
  if (!entry.includes('*')) return isUrl(entry.replace(/\/+$/, ''));
  return PATTERN.test(entry) && isUrl(entry.replace('*', '0'));
}

export function corsOriginMatchers(entries: readonly string[]): (string | RegExp)[] {
  return entries.map((e) => {
    if (!e.includes('*')) return e.replace(/\/+$/, '');
    const [before = '', after = ''] = e.split('*');
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${esc(before)}[0-9]+${esc(after)}$`);
  });
}
