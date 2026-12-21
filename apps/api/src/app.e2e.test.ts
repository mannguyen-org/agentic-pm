import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config/config.js';

const SECRETS = {
  JWT_SECRET: 'e2e-'.repeat(10),
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

const ALLOWED = 'https://pm.example.com';

describe('API khung (API-01) · không có DB (như preview)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const config = loadConfig({
      ...SECRETS,
      LOG_LEVEL: 'silent',
      CORS_ORIGINS: `${ALLOWED},https://pm-pr-*.example.com`,
      SOURCE_COMMIT: 'abc1234',
    });
    app = await createApp(config);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('GET /health → 200, không phụ thuộc DB', async () => {
    const res = await http().get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', commit: 'abc1234', db: 'not_configured' });
    expect(typeof res.body.version).toBe('string');
    expect(typeof res.body.uptimeS).toBe('number');
  });

  it('GET /health/ready → 503 khi chưa cấu hình DB', async () => {
    const res = await http().get('/health/ready').expect(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('GET /docs-json → OpenAPI 3 có /health', async () => {
    const res = await http().get('/docs-json').expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/health', '/health/ready']),
    );
  });

  it('route bảo vệ, không token → 401 đúng định dạng', async () => {
    const res = await http().get('/auth/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('GET /docs → Swagger UI', async () => {
    const res = await http().get('/docs').redirects(1).expect(200);
    expect(res.text).toContain('swagger-ui');
  });

  it('route không tồn tại → 404 đúng định dạng, có requestId', async () => {
    const res = await http().get('/khong-co').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('nhận X-Request-Id hợp lệ và trả lại, bỏ qua giá trị bẩn', async () => {
    const ok = await http().get('/health').set('X-Request-Id', 'req-abc-123');
    expect(ok.headers['x-request-id']).toBe('req-abc-123');
    const bad = await http().get('/health').set('X-Request-Id', '<script>');
    expect(bad.headers['x-request-id']).not.toBe('<script>');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('có header bảo mật của helmet, không có x-powered-by', async () => {
    const res = await http().get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('CORS chỉ cho origin trong CORS_ORIGINS', async () => {
    const ok = await http().get('/health').set('Origin', ALLOWED);
    expect(ok.headers['access-control-allow-origin']).toBe(ALLOWED);
    const bad = await http().get('/health').set('Origin', 'https://evil.example.com');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const pr = await http().get('/health').set('Origin', 'https://pm-pr-37.example.com');
    expect(pr.headers['access-control-allow-origin']).toBe('https://pm-pr-37.example.com');
    const fake = await http().get('/health').set('Origin', 'https://pm-pr-37.example.com.evil.io');
    expect(fake.headers['access-control-allow-origin']).toBeUndefined();
  });
});

const dbUrl = process.env['DATABASE_URL'];

describe.skipIf(!dbUrl)('API khung (API-01) · có Postgres', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp(loadConfig({ ...SECRETS, LOG_LEVEL: 'silent', DATABASE_URL: dbUrl }));
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('GET /health/ready → 200 khi DB trả lời', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('GET /health báo db configured', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.db).toBe('configured');
  });
});

describe('API khung · production tắt /docs (API-02, lựa chọn 4a)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp(loadConfig({ ...SECRETS, LOG_LEVEL: 'silent', NODE_ENV: 'production' }));
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('/docs và /docs-json → 404', async () => {
    await request(app.getHttpServer()).get('/docs').expect(404);
    await request(app.getHttpServer()).get('/docs-json').expect(404);
  });
});
