/**
 * E2E xác thực & phân quyền (API-02) trên Postgres thật. Thiếu DATABASE_URL thì bỏ qua (CI luôn có).
 * Mỗi lần đăng nhập cần mã TOTP mới (chống dùng lại) → helper xoá totpLastStep trước khi login.
 */
import type { INestApplication } from '@nestjs/common';
import { generateSecret, generateSync } from 'otplib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { upsertPmUser } from './pm-user.js';

const url = process.env['DATABASE_URL'];
const KEY = Buffer.alloc(32, 9).toString('base64');
const EMAIL = 'pm@example.com';
const PASSWORD = 'mat-khau-rat-dai-123';
const WRONG = 'Email, mật khẩu hoặc mã 2FA không đúng';

describe.skipIf(!url)('API-02 · xác thực & phân quyền', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let totpSecret: string;
  let ipSeq = 0;
  const http = () => request(app.getHttpServer());
  const ip = () => `198.51.100.${++ipSeq}`;

  // Mỗi lần gọi xoá totpLastStep để cùng một mã TOTP dùng lại được trong test.
  const login = (body: Record<string, string> = {}, fromIp = ip()) => ({
    expect: async (status: number) => {
      await db.pmUser.updateMany({ data: { totpLastStep: null } });
      return http()
        .post('/auth/login')
        .set('CF-Connecting-IP', fromIp)
        .send({
          email: EMAIL,
          password: PASSWORD,
          totp: generateSync({ secret: totpSecret }),
          ...body,
        })
        .expect(status);
    },
  });
  const refreshCookie = (res: request.Response) => {
    const raw = res.headers['set-cookie'];
    const list = Array.isArray(raw) ? raw : [raw ?? ''];
    return (list.find((c) => c.startsWith('apm_refresh=')) ?? '').split(';')[0] ?? '';
  };
  const pmToken = async () => (await login().expect(200)).body.accessToken as string;

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    totpSecret = generateSecret();
    await upsertPmUser(db, { email: EMAIL, password: PASSWORD, totpSecret }, KEY);
    app = await createApp(
      loadConfig({
        DATABASE_URL: url,
        LOG_LEVEL: 'silent',
        JWT_SECRET: 'auth-e2e-'.repeat(5),
        AUTH_ENCRYPTION_KEY: KEY,
      }),
    );
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  describe('đăng nhập PM (email + mật khẩu + TOTP, một bước)', () => {
    it('đúng → access token 15 phút + refresh cookie httpOnly/Strict/Path=/auth', async () => {
      const res = await login().expect(200);
      expect(res.body).toEqual({ accessToken: expect.any(String), expiresIn: 900 });
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('apm_refresh='),
      );
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\/auth/);
      expect(await db.auditLog.count({ where: { action: 'auth.login.success' } })).toBeGreaterThan(
        0,
      );
    });

    it('GET /auth/me với access token → principal PM', async () => {
      const res = await http()
        .get('/auth/me')
        .auth(await pmToken(), { type: 'bearer' })
        .expect(200);
      expect(res.body).toMatchObject({ kind: 'user', role: 'pm', name: EMAIL });
    });

    it.each([
      ['sai mật khẩu', { password: 'sai-mat-khau-123456' }],
      ['sai TOTP', { totp: '000000' }],
      ['email không tồn tại', { email: 'khong-co@example.com' }],
    ])('%s → 401 cùng một thông báo', async (_, body) => {
      const res = await login(body).expect(401);
      expect(res.body.error.message).toBe(WRONG);
    });

    it('thiếu trường → 400', async () => {
      await http()
        .post('/auth/login')
        .set('CF-Connecting-IP', ip())
        .send({ email: EMAIL })
        .expect(400);
    });

    it('đăng nhập thất bại có ghi audit, không lộ mật khẩu', async () => {
      const logs = await db.auditLog.findMany({ where: { action: 'auth.login.failed' } });
      expect(logs.length).toBeGreaterThan(0);
      expect(JSON.stringify(logs)).not.toContain('sai-mat-khau');
    });
  });

  describe('refresh xoay vòng, phát hiện dùng lại, logout', () => {
    it('refresh → token mới; dùng lại cookie cũ → 401 và thu hồi cả họ', async () => {
      const c1 = refreshCookie(await login().expect(200));
      const r2 = await http().post('/auth/refresh').set('Cookie', c1).expect(200);
      expect(r2.body.accessToken).toEqual(expect.any(String));
      const c2 = refreshCookie(r2);
      expect(c2).not.toBe(c1);

      await http().post('/auth/refresh').set('Cookie', c1).expect(401);
      await http().post('/auth/refresh').set('Cookie', c2).expect(401);
      expect(await db.auditLog.count({ where: { action: 'auth.refresh.reuse' } })).toBe(1);
    });

    it('không có cookie → 401', async () => {
      await http().post('/auth/refresh').expect(401);
    });

    it('logout → 204, refresh sau đó → 401', async () => {
      const c = refreshCookie(await login().expect(200));
      await http().post('/auth/logout').set('Cookie', c).expect(204);
      await http().post('/auth/refresh').set('Cookie', c).expect(401);
    });
  });

  describe('service token và phân quyền', () => {
    let reporterToken = '';
    let runnerToken = '';
    let reporterId = '';

    it('PM tạo token → 201, token chỉ hiện một lần', async () => {
      const token = await pmToken();
      const r = await http()
        .post('/auth/service-tokens')
        .auth(token, { type: 'bearer' })
        .send({ name: 'hermes', role: 'reporter' })
        .expect(201);
      expect(r.body).toMatchObject({ name: 'hermes', role: 'reporter' });
      expect(r.body.token).toMatch(/^apm_/);
      reporterToken = r.body.token;
      reporterId = r.body.id;

      const rr = await http()
        .post('/auth/service-tokens')
        .auth(token, { type: 'bearer' })
        .send({ name: 'runner-1', role: 'runner' })
        .expect(201);
      runnerToken = rr.body.token;

      const list = await http()
        .get('/auth/service-tokens')
        .auth(token, { type: 'bearer' })
        .expect(200);
      expect(list.body).toHaveLength(2);
      expect(JSON.stringify(list.body)).not.toContain('apm_');
      expect(list.body[0]).not.toHaveProperty('tokenHash');
    });

    it('trùng tên → 409', async () => {
      await http()
        .post('/auth/service-tokens')
        .auth(await pmToken(), { type: 'bearer' })
        .send({ name: 'hermes', role: 'reporter' })
        .expect(409);
    });

    it('role không hợp lệ (pm) → 400', async () => {
      await http()
        .post('/auth/service-tokens')
        .auth(await pmToken(), { type: 'bearer' })
        .send({ name: 'x', role: 'pm' })
        .expect(400);
    });

    it('reporter GET /auth/me → 200', async () => {
      const r = await http().get('/auth/me').auth(reporterToken, { type: 'bearer' }).expect(200);
      expect(r.body).toMatchObject({ kind: 'service', role: 'reporter', name: 'hermes' });
    });

    it('DoD: reporter token gọi POST → 403', async () => {
      const r = await http()
        .post('/auth/service-tokens')
        .auth(reporterToken, { type: 'bearer' })
        .send({ name: 'hack', role: 'runner' })
        .expect(403);
      expect(r.body.error.code).toBe('FORBIDDEN');
      await http().post('/auth/logout').auth(reporterToken, { type: 'bearer' }).expect(204);
    });

    it('runner gọi route chỉ dành cho PM → 403', async () => {
      await http().get('/auth/service-tokens').auth(runnerToken, { type: 'bearer' }).expect(403);
    });

    it('token rác → 401', async () => {
      await http().get('/auth/me').auth('apm_khongtontai', { type: 'bearer' }).expect(401);
      await http().get('/auth/me').auth('a.b.c', { type: 'bearer' }).expect(401);
    });

    it('PM thu hồi token → 204, token đó → 401, có audit', async () => {
      await http()
        .delete(`/auth/service-tokens/${reporterId}`)
        .auth(await pmToken(), { type: 'bearer' })
        .expect(204);
      await http().get('/auth/me').auth(reporterToken, { type: 'bearer' }).expect(401);
      expect(await db.auditLog.count({ where: { action: 'auth.token.revoke' } })).toBe(1);
    });
  });

  describe('chống dò mật khẩu', () => {
    it('cùng IP quá 5 lần trong 15 phút → 429', async () => {
      const fromIp = '203.0.113.50';
      for (let i = 0; i < 5; i++) {
        await login({ email: 'nobody@example.com' }, fromIp).expect(401);
      }
      await login({ email: 'nobody@example.com' }, fromIp).expect(429);
    });

    it('cùng tài khoản sai 5 lần → khoá 15 phút, mật khẩu đúng cũng bị từ chối', async () => {
      for (let i = 0; i < 5; i++) {
        await login({ password: 'sai-mat-khau-123456' }).expect(401);
      }
      const res = await login().expect(401);
      expect(res.body.error.message).toBe(WRONG);
      const user = await db.pmUser.findUniqueOrThrow({ where: { email: EMAIL } });
      expect(user.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
    });
  });
});
