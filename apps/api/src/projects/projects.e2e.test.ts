/**
 * E2E API-03 (Projects, Questions, Requirements) trên Postgres thật, kho S3 giả.
 * DoD: tạo dự án qua API sinh đủ 8 phase + 7 gate.
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { FakeStorage, pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'projects-e2e-'.repeat(4);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
};

describe.skipIf(!url)('API-03 · projects, questions, requirements', () => {
  let app: INestApplication;
  let noStorageApp: INestApplication;
  let db: PrismaClient;
  const storage = new FakeStorage();
  let pm = '';
  let runner = '';
  let reporter = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const newCode = () => `PRJ-${++seq}`;
  const createProject = async (body: Record<string, unknown> = {}) =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: newCode(), name: 'Dự án thử', ...body })
        .expect(201)
    ).body as { id: string; code: string };

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig(CONFIG), { storage });
    await app.init();
    noStorageApp = await createApp(loadConfig(CONFIG));
    await noStorageApp.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await noStorageApp?.close();
    await db?.$disconnect();
  });

  describe('projects', () => {
    it('DoD: POST /projects → 201, sinh đủ 8 phase P0–P7 + 7 gate G1–G7', async () => {
      const res = await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: 'ACME-CRM', name: 'CRM cho ACME', techStack: { web: 'nextjs' } })
        .expect(201);
      const p = res.body;
      expect(p).toMatchObject({
        code: 'ACME-CRM',
        name: 'CRM cho ACME',
        status: 'active',
        currentPhase: 'P0',
        techStack: { web: 'nextjs' },
        openBlockingQuestions: 0,
      });
      expect(p.phases.map((x: { code: string }) => x.code)).toEqual([
        'P0',
        'P1',
        'P2',
        'P3',
        'P4',
        'P5',
        'P6',
        'P7',
      ]);
      expect(p.phases[0].status).toBe('active');
      expect(p.phases[0].startedAt).toBeTruthy();
      expect(p.phases.slice(1).every((x: { status: string }) => x.status === 'pending')).toBe(true);
      expect(p.phases.map((x: { gate: { code: string } | null }) => x.gate?.code ?? null)).toEqual([
        'G1',
        'G2',
        'G3',
        'G4',
        'G5',
        'G6',
        'G7',
        null,
      ]);
      expect(p.phases[0].gate).toMatchObject({ name: 'Yêu cầu', status: 'open' });
      expect(p.phases[0].gate.checklist[0]).toEqual({
        key: 'no_blocking_questions',
        item: 'Không còn câu hỏi blocking',
        checked: true, // API-05: mục auto, dự án mới chưa có câu hỏi blocking
        auto: true,
      });
      // API-05: P0 có sẵn task analyst/req-clarify, đã vào hàng đợi (2a)
      const tasks = await db.task.findMany({ where: { phase: { projectId: p.id } } });
      expect(tasks.map((t) => [t.agentRole, t.skill, t.status])).toEqual([
        ['analyst', 'req-clarify', 'queued'],
      ]);

      // Trong DB thật
      expect(await db.phase.count({ where: { projectId: p.id } })).toBe(8);
      expect(await db.gate.count({ where: { phase: { projectId: p.id } } })).toBe(7);
      expect(await db.auditLog.count({ where: { action: 'project.create', entityId: p.id } })).toBe(
        1,
      );
    });

    it('trùng code → 409, không tạo phase thừa', async () => {
      const before = await db.phase.count();
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: 'ACME-CRM', name: 'x' })
        .expect(409);
      expect(await db.phase.count()).toBe(before);
    });

    it('code sai định dạng → 400', async () => {
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: 'acme crm', name: 'x' })
        .expect(400);
    });

    it('khách hàng: tạo mới kèm dự án, hoặc dùng customerId có sẵn', async () => {
      const a = await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: newCode(), name: 'A', customer: { name: 'ACME', contactEmail: 'a@acme.io' } })
        .expect(201);
      expect(a.body.customer).toMatchObject({ name: 'ACME' });
      const b = await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: newCode(), name: 'B', customerId: a.body.customer.id })
        .expect(201);
      expect(b.body.customer.id).toBe(a.body.customer.id);
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: newCode(), name: 'C', customerId: '0190a6f0-0000-7000-8000-000000000000' })
        .expect(404);
    });

    it('GET /projects (lọc status) và GET /projects/:id; reporter được đọc', async () => {
      const p = await createProject();
      const list = await http().get('/projects?status=active').set(auth(reporter)).expect(200);
      expect(list.body.some((x: { id: string }) => x.id === p.id)).toBe(true);
      const one = await http().get(`/projects/${p.id}`).set(auth(reporter)).expect(200);
      expect(one.body.phases).toHaveLength(8);
      await http().get('/projects/0190a6f0-0000-7000-8000-000000000000').set(auth(pm)).expect(404);
    });

    it('PATCH /projects/:id: đổi tên/status (không có DELETE, lựa chọn 3a), có audit', async () => {
      const p = await createProject();
      const res = await http()
        .patch(`/projects/${p.id}`)
        .set(auth(pm))
        .send({ name: 'Tên mới', status: 'paused' })
        .expect(200);
      expect(res.body).toMatchObject({ name: 'Tên mới', status: 'paused' });
      expect(await db.auditLog.count({ where: { action: 'project.update', entityId: p.id } })).toBe(
        1,
      );
      await http().delete(`/projects/${p.id}`).set(auth(pm)).expect(404);
    });

    it('DoD API-02 vẫn giữ: reporter POST /projects → 403; runner tạo dự án → 403', async () => {
      await http()
        .post('/projects')
        .set(auth(reporter))
        .send({ code: newCode(), name: 'x' })
        .expect(403);
      await http()
        .post('/projects')
        .set(auth(runner))
        .send({ code: newCode(), name: 'x' })
        .expect(403);
    });
  });

  describe('questions (blocking, open → sent → answered)', () => {
    it('runner (Analyst) tạo câu hỏi blocking; dự án đếm câu blocking còn mở', async () => {
      const p = await createProject();
      const q = await http()
        .post(`/projects/${p.id}/questions`)
        .set(auth(runner))
        .send({ text: 'Có cần SSO không?', blocking: true })
        .expect(201);
      expect(q.body).toMatchObject({ status: 'open', blocking: true, answer: null });
      await http()
        .post(`/projects/${p.id}/questions`)
        .set(auth(pm))
        .send({ text: 'Màu chủ đạo?' })
        .expect(201);
      const detail = await http().get(`/projects/${p.id}`).set(auth(pm)).expect(200);
      expect(detail.body.openBlockingQuestions).toBe(1);
    });

    it('PM sửa → gửi → trả lời; câu đã trả lời không sửa được (409); có audit', async () => {
      const p = await createProject();
      const base = `/projects/${p.id}/questions`;
      const q = (await http().post(base).set(auth(pm)).send({ text: 'v1' }).expect(201)).body;
      await http()
        .patch(`${base}/${q.id}`)
        .set(auth(pm))
        .send({ text: 'v2', blocking: true })
        .expect(200);
      const sent = await http().post(`${base}/${q.id}/send`).set(auth(pm)).expect(200);
      expect(sent.body.status).toBe('sent');
      await http().post(`${base}/${q.id}/send`).set(auth(pm)).expect(409);
      const ans = await http()
        .post(`${base}/${q.id}/answer`)
        .set(auth(pm))
        .send({ answer: 'Có, Google Workspace' })
        .expect(200);
      expect(ans.body).toMatchObject({
        status: 'answered',
        text: 'v2',
        answer: 'Có, Google Workspace',
      });
      expect(ans.body.answeredAt).toBeTruthy();
      await http().patch(`${base}/${q.id}`).set(auth(pm)).send({ text: 'v3' }).expect(409);
      expect(
        await db.auditLog.count({ where: { entityId: q.id, action: { startsWith: 'question.' } } }),
      ).toBe(4);
    });

    it('lọc theo status; câu hỏi của dự án khác → 404; reporter không tạo được', async () => {
      const p = await createProject();
      const other = await createProject();
      const base = `/projects/${p.id}/questions`;
      const q = (await http().post(base).set(auth(pm)).send({ text: 'a' }).expect(201)).body;
      await http().post(base).set(auth(pm)).send({ text: 'b' }).expect(201);
      await http().post(`${base}/${q.id}/send`).set(auth(pm)).expect(200);
      const open = await http().get(`${base}?status=open`).set(auth(reporter)).expect(200);
      expect(open.body.map((x: { text: string }) => x.text)).toEqual(['b']);
      await http().post(`/projects/${other.id}/questions/${q.id}/send`).set(auth(pm)).expect(404);
      await http().post(base).set(auth(reporter)).send({ text: 'x' }).expect(403);
    });
  });

  describe('requirements (presigned URL, lựa chọn 1a/2a/4a)', () => {
    it('xin URL → upload → complete: lưu sha256 + size, có audit; runner tải được', async () => {
      const p = await createProject();
      const base = `/projects/${p.id}/requirements`;
      const body = Buffer.from('%PDF-1.7 yêu cầu');
      const res = await http()
        .post(base)
        .set(auth(pm))
        .send({ filename: 'Yêu cầu.pdf', contentType: 'application/pdf', size: body.length })
        .expect(201);
      expect(res.body.file).toMatchObject({ filename: 'Yêu cầu.pdf', status: 'pending' });
      expect(res.body.upload).toMatchObject({
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
      });
      expect(res.body.upload.url).toContain(`projects/${p.id}/requirements/${res.body.file.id}/`);

      // chưa upload → 409
      await http().post(`${base}/${res.body.file.id}/complete`).set(auth(pm)).expect(409);
      storage.putFromUrl(res.body.upload.url, body, 'application/pdf');
      const done = await http()
        .post(`${base}/${res.body.file.id}/complete`)
        .set(auth(pm))
        .expect(200);
      expect(done.body).toMatchObject({ status: 'uploaded', size: body.length });
      expect(done.body.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(
        await db.auditLog.count({
          where: { entityId: res.body.file.id, action: 'requirement.upload' },
        }),
      ).toBe(1);

      const list = await http().get(base).set(auth(runner)).expect(200);
      expect(list.body).toHaveLength(1);
      const dl = await http()
        .get(`${base}/${res.body.file.id}/download`)
        .set(auth(runner))
        .expect(200);
      expect(dl.body.url).toContain('dl=Y%C3%AAu');
    });

    it('file thật khác khai báo (size/type) → 422 và xoá object', async () => {
      const p = await createProject();
      const base = `/projects/${p.id}/requirements`;
      const res = await http()
        .post(base)
        .set(auth(pm))
        .send({ filename: 'a.png', contentType: 'image/png', size: 10 })
        .expect(201);
      storage.putFromUrl(res.body.upload.url, Buffer.alloc(99), 'image/png');
      await http().post(`${base}/${res.body.file.id}/complete`).set(auth(pm)).expect(422);
      expect(storage.removed.some((k) => k.includes(res.body.file.id))).toBe(true);
    });

    it('loại file/dung lượng sai → 400; reporter → 403; chưa upload thì không tải (409)', async () => {
      const p = await createProject();
      const base = `/projects/${p.id}/requirements`;
      await http()
        .post(base)
        .set(auth(pm))
        .send({ filename: 'x.exe', contentType: 'application/octet-stream', size: 10 })
        .expect(400);
      await http()
        .post(base)
        .set(auth(pm))
        .send({ filename: 'x.pdf', contentType: 'application/pdf', size: 60 * 1024 * 1024 })
        .expect(400);
      await http()
        .post(base)
        .set(auth(reporter))
        .send({ filename: 'x.pdf', contentType: 'application/pdf', size: 10 })
        .expect(403);
      const r = await http()
        .post(base)
        .set(auth(pm))
        .send({ filename: 'x.pdf', contentType: 'application/pdf', size: 10 })
        .expect(201);
      await http().get(`${base}/${r.body.file.id}/download`).set(auth(pm)).expect(409);
    });

    it('chưa cấu hình S3 (preview) → 503', async () => {
      const p = await createProject();
      const res = await request(noStorageApp.getHttpServer())
        .post(`/projects/${p.id}/requirements`)
        .set(auth(pm))
        .send({ filename: 'a.pdf', contentType: 'application/pdf', size: 10 })
        .expect(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    });
  });
});
