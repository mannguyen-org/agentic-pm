import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

describe('loadConfig: đọc và kiểm tra biến môi trường bằng zod', () => {
  it('giá trị mặc định khi env trống', () => {
    expect(loadConfig({})).toEqual({
      port: 3001,
      nodeEnv: 'development',
      logLevel: 'info',
      databaseUrl: undefined,
      corsOrigins: [],
      commit: null,
    });
  });

  it('đọc đủ biến, tách CORS_ORIGINS theo dấu phẩy', () => {
    const cfg = loadConfig({
      PORT: '8080',
      NODE_ENV: 'production',
      LOG_LEVEL: 'warn',
      DATABASE_URL: 'postgres://u:p@db:5432/x',
      CORS_ORIGINS: 'https://pm.example.com, https://pm-pr-1.example.com',
      SOURCE_COMMIT: 'abc1234',
    });
    expect(cfg).toEqual({
      port: 8080,
      nodeEnv: 'production',
      logLevel: 'warn',
      databaseUrl: 'postgres://u:p@db:5432/x',
      corsOrigins: ['https://pm.example.com', 'https://pm-pr-1.example.com'],
      commit: 'abc1234',
    });
  });

  it('DATABASE_URL rỗng coi như không có (preview của Coolify)', () => {
    expect(loadConfig({ DATABASE_URL: '' }).databaseUrl).toBeUndefined();
  });

  it.each([
    [{ PORT: 'abc' }, 'PORT'],
    [{ PORT: '70000' }, 'PORT'],
    [{ NODE_ENV: 'staging' }, 'NODE_ENV'],
    [{ LOG_LEVEL: 'verbose' }, 'LOG_LEVEL'],
    [{ DATABASE_URL: 'mysql://u:p@db/x' }, 'DATABASE_URL'],
    [{ CORS_ORIGINS: 'pm.example.com' }, 'CORS_ORIGINS'],
  ])('báo lỗi rõ tên biến khi sai: %o', (env, key) => {
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(key);
  });

  it('không in giá trị biến (có thể là secret) trong thông báo lỗi', () => {
    let msg = '';
    try {
      loadConfig({ DATABASE_URL: 'mysql://admin:SieuBiMat@db/x' });
    } catch (e) {
      msg = e instanceof Error ? e.message : '';
    }
    expect(msg).toContain('DATABASE_URL');
    expect(msg).not.toContain('SieuBiMat');
  });
});
