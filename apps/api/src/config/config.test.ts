import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const JWT = 'j'.repeat(40);
const KEY = Buffer.alloc(32, 7).toString('base64');
/** Hai secret bắt buộc (API-02). */
const S = { JWT_SECRET: JWT, AUTH_ENCRYPTION_KEY: KEY };

describe('loadConfig: đọc và kiểm tra biến môi trường bằng zod', () => {
  it('giá trị mặc định khi chỉ có 2 secret bắt buộc', () => {
    expect(loadConfig(S)).toEqual({
      port: 3001,
      nodeEnv: 'development',
      logLevel: 'info',
      databaseUrl: undefined,
      corsOrigins: [],
      commit: null,
      jwtSecret: JWT,
      authEncryptionKey: KEY,
      docsEnabled: true,
      cookieSecure: false,
      s3: null,
      queue: null,
      github: null,
      report: { consoleUrl: 'http://localhost:3000', monthlyBudgetUsd: null },
    });
  });

  it('production: tắt /docs và cookie Secure, trừ khi bật DOCS_ENABLED (preview)', () => {
    const prod = loadConfig({ ...S, NODE_ENV: 'production' });
    expect(prod.docsEnabled).toBe(false);
    expect(prod.cookieSecure).toBe(true);
    expect(loadConfig({ ...S, NODE_ENV: 'production', DOCS_ENABLED: 'true' }).docsEnabled).toBe(
      true,
    );
    expect(loadConfig({ ...S, DOCS_ENABLED: 'false' }).docsEnabled).toBe(false);
  });

  it.each([
    [{ AUTH_ENCRYPTION_KEY: KEY }, 'JWT_SECRET'],
    [{ JWT_SECRET: 'ngan-qua', AUTH_ENCRYPTION_KEY: KEY }, 'JWT_SECRET'],
    [{ JWT_SECRET: JWT }, 'AUTH_ENCRYPTION_KEY'],
    [
      { JWT_SECRET: JWT, AUTH_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') },
      'AUTH_ENCRYPTION_KEY',
    ],
    [{ ...S, DOCS_ENABLED: 'yes' }, 'DOCS_ENABLED'],
  ])('secret thiếu hoặc sai: %o', (env, key) => {
    expect(() => loadConfig(env)).toThrow(key);
  });

  it('đọc đủ biến, tách CORS_ORIGINS theo dấu phẩy', () => {
    const cfg = loadConfig({
      ...S,
      PORT: '8080',
      NODE_ENV: 'production',
      LOG_LEVEL: 'warn',
      DATABASE_URL: 'postgres://u:p@db:5432/x',
      CORS_ORIGINS: 'https://pm.example.com, https://pm-pr-*.example.com',
      SOURCE_COMMIT: 'abc1234',
    });
    expect(cfg).toEqual({
      port: 8080,
      nodeEnv: 'production',
      logLevel: 'warn',
      databaseUrl: 'postgres://u:p@db:5432/x',
      corsOrigins: ['https://pm.example.com', 'https://pm-pr-*.example.com'],
      commit: 'abc1234',
      jwtSecret: JWT,
      authEncryptionKey: KEY,
      docsEnabled: false,
      cookieSecure: true,
      s3: null,
      queue: null,
      github: null,
      report: { consoleUrl: 'https://pm.example.com', monthlyBudgetUsd: null },
    });
  });

  it('DATABASE_URL rỗng coi như không có (preview của Coolify)', () => {
    expect(loadConfig({ ...S, DATABASE_URL: '' }).databaseUrl).toBeUndefined();
  });

  it.each([
    [{ PORT: 'abc' }, 'PORT'],
    [{ PORT: '70000' }, 'PORT'],
    [{ NODE_ENV: 'staging' }, 'NODE_ENV'],
    [{ LOG_LEVEL: 'verbose' }, 'LOG_LEVEL'],
    [{ DATABASE_URL: 'mysql://u:p@db/x' }, 'DATABASE_URL'],
    [{ CORS_ORIGINS: 'pm.example.com' }, 'CORS_ORIGINS'],
    [{ CORS_ORIGINS: 'https://*' }, 'CORS_ORIGINS'],
  ])('báo lỗi rõ tên biến khi sai: %o', (env, key) => {
    expect(() => loadConfig({ ...S, ...env })).toThrow(ConfigError);
    expect(() => loadConfig({ ...S, ...env })).toThrow(key);
  });

  it('không in giá trị biến (có thể là secret) trong thông báo lỗi', () => {
    let msg = '';
    try {
      loadConfig({ ...S, DATABASE_URL: 'mysql://admin:SieuBiMat@db/x', JWT_SECRET: 'ngan' });
    } catch (e) {
      msg = e instanceof Error ? e.message : '';
    }
    expect(msg).toContain('DATABASE_URL');
    expect(msg).not.toContain('SieuBiMat');
    expect(msg).toContain('JWT_SECRET');
    expect(msg).not.toContain('ngan');
  });
});

describe('loadConfig: S3 (Garage, API-03)', () => {
  const S3 = {
    S3_ENDPOINT: 'http://garage-x:3900',
    S3_BUCKET: 'artifacts',
    S3_ACCESS_KEY: 'GKtest',
    S3_SECRET_KEY: 'secret-s3-value',
  };

  it('không có biến S3 nào (hoặc tất cả rỗng như preview) → s3 = null', () => {
    expect(loadConfig(S).s3).toBeNull();
    const empty = Object.fromEntries(
      [...Object.keys(S3), 'S3_REGION', 'S3_PUBLIC_ENDPOINT', 'S3_FORCE_PATH_STYLE'].map((k) => [
        k,
        '',
      ]),
    );
    expect(loadConfig({ ...S, ...empty }).s3).toBeNull();
  });

  it('đủ 4 biến → mặc định region garage, path-style, public = endpoint', () => {
    expect(loadConfig({ ...S, ...S3 }).s3).toEqual({
      endpoint: 'http://garage-x:3900',
      publicEndpoint: 'http://garage-x:3900',
      region: 'garage',
      bucket: 'artifacts',
      accessKeyId: 'GKtest',
      secretAccessKey: 'secret-s3-value',
      forcePathStyle: true,
    });
  });

  it('S3_PUBLIC_ENDPOINT, S3_REGION, S3_FORCE_PATH_STYLE ghi đè', () => {
    const c = loadConfig({
      ...S,
      ...S3,
      S3_PUBLIC_ENDPOINT: 'https://s3-pm.example.com',
      S3_REGION: 'auto',
      S3_FORCE_PATH_STYLE: 'false',
    }).s3;
    expect(c).toMatchObject({
      publicEndpoint: 'https://s3-pm.example.com',
      region: 'auto',
      forcePathStyle: false,
    });
  });

  it('thiếu một phần → lỗi nêu tên biến thiếu, không in secret', () => {
    const partial: Record<string, string> = { ...S3 };
    delete partial['S3_SECRET_KEY'];
    expect(() => loadConfig({ ...S, ...partial })).toThrow(ConfigError);
    try {
      loadConfig({ ...S, ...partial, S3_ACCESS_KEY: 'GKtest' });
    } catch (e) {
      expect((e as Error).message).toMatch(/S3_SECRET_KEY/);
      expect((e as Error).message).not.toContain('GKtest');
    }
  });
});

describe('loadConfig: hàng đợi BullMQ (RUN-01)', () => {
  const S = {
    JWT_SECRET: 'x'.repeat(32),
    AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };

  it('không có REDIS_URL (hoặc rỗng) → queue = null', () => {
    expect(loadConfig(S).queue).toBeNull();
    expect(loadConfig({ ...S, REDIS_URL: '' }).queue).toBeNull();
  });

  it('có REDIS_URL → mặc định 4 / 2, backoff 10 phút, tiền tố apm', () => {
    expect(loadConfig({ ...S, REDIS_URL: 'redis://redis:6379' }).queue).toEqual({
      redisUrl: 'redis://redis:6379',
      prefix: 'apm',
      limits: { global: 4, perProject: 2 },
      retryBackoffMs: 600_000,
    });
  });

  it('ghi đè giới hạn, backoff, tiền tố; giá trị sai → lỗi nêu tên biến', () => {
    expect(
      loadConfig({
        ...S,
        REDIS_URL: 'rediss://r:6380',
        QUEUE_PREFIX: 'apm-staging',
        QUEUE_GLOBAL_CONCURRENCY: '6',
        QUEUE_PROJECT_CONCURRENCY: '3',
        QUEUE_RETRY_BACKOFF_MS: '1000',
      }).queue,
    ).toEqual({
      redisUrl: 'rediss://r:6380',
      prefix: 'apm-staging',
      limits: { global: 6, perProject: 3 },
      retryBackoffMs: 1000,
    });
    expect(() => loadConfig({ ...S, REDIS_URL: 'http://x' })).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ ...S, QUEUE_GLOBAL_CONCURRENCY: '0' })).toThrow(
      /QUEUE_GLOBAL_CONCURRENCY/,
    );
  });
});

describe('loadConfig: GitHub App (RUN-02)', () => {
  const S = {
    JWT_SECRET: 'x'.repeat(32),
    AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  const PEM = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n';
  const B64 = Buffer.from(PEM).toString('base64');

  it('không có GITHUB_ORG → github = null; chỉ có org → app = null', () => {
    expect(loadConfig(S).github).toBeNull();
    expect(loadConfig({ ...S, GITHUB_ORG: 'mannguyen-org' }).github).toEqual({
      org: 'mannguyen-org',
      app: null,
      skillsRepo: null,
      templateRepo: null,
      pmLogin: null,
      apiUrl: null,
    });
  });

  it('GH-03: GITHUB_TEMPLATE_REPO (tên repo) + GITHUB_PM_LOGIN (login GitHub); sai → lỗi', () => {
    const g = loadConfig({
      ...S,
      GITHUB_ORG: 'o',
      GITHUB_TEMPLATE_REPO: 'project-template',
      GITHUB_PM_LOGIN: 'pm-login',
    }).github;
    expect(g).toMatchObject({ templateRepo: 'project-template', pmLogin: 'pm-login' });
    expect(() => loadConfig({ ...S, GITHUB_ORG: 'o', GITHUB_TEMPLATE_REPO: 'o/t' })).toThrow(
      /GITHUB_TEMPLATE_REPO/,
    );
    expect(() => loadConfig({ ...S, GITHUB_ORG: 'o', GITHUB_PM_LOGIN: '@pm' })).toThrow(
      /GITHUB_PM_LOGIN/,
    );
  });

  it('QA-01: GITHUB_API_URL (http/https) cho GitHub giả trong E2E; sai → lỗi', () => {
    expect(
      loadConfig({ ...S, GITHUB_ORG: 'o', GITHUB_API_URL: 'http://fake-github:4010' }).github
        ?.apiUrl,
    ).toBe('http://fake-github:4010');
    expect(() => loadConfig({ ...S, GITHUB_ORG: 'o', GITHUB_API_URL: 'ftp://x' })).toThrow(
      /GITHUB_API_URL/,
    );
  });

  it('SKL-01: SKILLS_REPO là tên repo trong org; sai cú pháp → lỗi; không có org thì bỏ qua', () => {
    expect(
      loadConfig({ ...S, GITHUB_ORG: 'o', SKILLS_REPO: 'agentic-pm-skills' }).github?.skillsRepo,
    ).toBe('agentic-pm-skills');
    expect(() => loadConfig({ ...S, GITHUB_ORG: 'o', SKILLS_REPO: 'o/x' })).toThrow(/SKILLS_REPO/);
    expect(loadConfig({ ...S, SKILLS_REPO: 'agentic-pm-skills' }).github).toBeNull();
  });

  it('đủ App ID + key → giải mã PEM từ base64', () => {
    expect(
      loadConfig({ ...S, GITHUB_ORG: 'o', GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY_B64: B64 })
        .github,
    ).toEqual({
      org: 'o',
      app: { appId: '123', privateKeyPem: PEM },
      skillsRepo: null,
      templateRepo: null,
      pmLogin: null,
      apiUrl: null,
    });
  });

  it('thiếu một nửa hoặc key không phải PEM → lỗi nêu tên biến, không in key', () => {
    expect(() => loadConfig({ ...S, GITHUB_APP_ID: '123' })).toThrow(/GITHUB_APP_PRIVATE_KEY_B64/);
    expect(() => loadConfig({ ...S, GITHUB_APP_PRIVATE_KEY_B64: B64 })).toThrow(/GITHUB_APP_ID/);
    const bad = Buffer.from('not a key').toString('base64');
    let msg = '';
    try {
      loadConfig({ ...S, GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY_B64: bad });
    } catch (e) {
      msg = String(e);
    }
    expect(msg).toMatch(/GITHUB_APP_PRIVATE_KEY_B64/);
    expect(msg).not.toContain(bad);
  });
});

describe('loadConfig: báo cáo hằng ngày (REP-01)', () => {
  it('mặc định: URL Console = origin CORS đầu tiên (không phải mẫu *), chưa đặt ngân sách tháng', () => {
    const c = loadConfig({
      ...S,
      CORS_ORIGINS: 'https://pm-pr-*.example.test,https://pm.example.test,http://localhost:3000',
    });
    expect(c.report).toEqual({ consoleUrl: 'https://pm.example.test', monthlyBudgetUsd: null });
    expect(loadConfig(S).report.consoleUrl).toBe('http://localhost:3000');
  });

  it('CONSOLE_URL và MONTHLY_BUDGET_USD đặt rõ thì dùng; bỏ "/" cuối', () => {
    const c = loadConfig({
      ...S,
      CONSOLE_URL: 'https://pm.example.test/',
      MONTHLY_BUDGET_USD: '400',
    });
    expect(c.report).toEqual({ consoleUrl: 'https://pm.example.test', monthlyBudgetUsd: 400 });
  });

  it('giá trị sai thì dừng app', () => {
    expect(() => loadConfig({ ...S, CONSOLE_URL: 'pm.example.test' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...S, MONTHLY_BUDGET_USD: '-1' })).toThrow(/MONTHLY_BUDGET_USD/);
  });
});
