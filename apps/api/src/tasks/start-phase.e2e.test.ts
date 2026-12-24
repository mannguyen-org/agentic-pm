/**
 * E2E UI-03 (Wizard tạo dự án) trên Postgres thật.
 * Wizard tạo dự án với startFirstPhase=false (task P0 giữ draft), tải file yêu cầu,
 * rồi mới POST /projects/:id/start: agent P0 không chạy trước khi có file.
 */
import { ConflictException, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';
import { TasksService } from './tasks.service.js';

const url = process.env['DATABASE_URL'];
const JWT = 'start-phase-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
};

interface StartBody {
  projectId: string;
  phase: string;
  queued: string[];
  waiting: string[];
}

describe.skipIf(!url)('UI-03 · tạo dự án chưa chạy P0, rồi start', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let scheduler = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const create = async (extra: Record<string, unknown>) =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `WIZ-${++seq}`, name: 'Dự án wizard', bootstrapRepo: false, ...extra })
        .expect(201)
    ).body as { id: string };

  const p0Statuses = async (projectId: string) =>
    (
      await db.task.findMany({
        where: { phase: { projectId, code: 'P0' } },
        select: { status: true },
      })
    ).map((t) => t.status);

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    scheduler = await serviceBearer(db, 'scheduler');
    app = await createApp(loadConfig(CONFIG));
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('mặc định (không gửi cờ) vẫn xếp hàng P0 ngay như trước', async () => {
    const p = await create({});
    const statuses = await p0Statuses(p.id);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses).toContain('queued');
  });

  it('startFirstPhase=false: P0 giữ draft, không có audit task.transition', async () => {
    const p = await create({ startFirstPhase: false });
    const statuses = await p0Statuses(p.id);
    expect(statuses.length).toBeGreaterThan(0);
    expect(new Set(statuses)).toEqual(new Set(['draft']));
    const transitions = await db.auditLog.count({
      where: {
        action: 'task.transition',
        entityId: {
          in: (await db.task.findMany({ where: { phase: { projectId: p.id } } })).map((t) => t.id),
        },
      },
    });
    expect(transitions).toBe(0);
  });

  it('DoD: start xếp hàng task P0 sẵn sàng, ghi audit project.start; gọi lại an toàn', async () => {
    const p = await create({ startFirstPhase: false });
    const first = (await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(200))
      .body as StartBody;
    expect(first.phase).toBe('P0');
    expect(first.queued.length).toBeGreaterThan(0);

    const tasks = await db.task.findMany({ where: { phase: { projectId: p.id, code: 'P0' } } });
    const byId = new Map(tasks.map((t) => [t.id, t.status]));
    for (const id of first.queued) expect(byId.get(id)).toBe('queued');
    for (const id of first.waiting) expect(byId.get(id)).toBe('draft');
    expect(first.queued.length + first.waiting.length).toBe(tasks.length);

    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'project.start', entityId: p.id },
    });
    expect(audit.payload).toMatchObject({ phase: 'P0', queued: first.queued });

    const again = (await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(200))
      .body as StartBody;
    expect(again.queued).toEqual([]);
    expect(await p0Statuses(p.id)).toEqual(tasks.map((t) => byId.get(t.id)));
  });

  it('start dự án đã tạm dừng → 409; không có dự án → 404; scheduler → 403', async () => {
    const p = await create({ startFirstPhase: false });
    await http().patch(`/projects/${p.id}`).set(auth(pm)).send({ status: 'paused' }).expect(200);
    await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(409);
    await http()
      .post('/projects/00000000-0000-7000-8000-000000000000/start')
      .set(auth(pm))
      .expect(404);
    const q = await create({ startFirstPhase: false });
    await http().post(`/projects/${q.id}/start`).set(auth(scheduler)).expect(403);
  });

  it('task chờ phụ thuộc chưa duyệt giữ draft, trả trong waiting', async () => {
    const p = await create({ startFirstPhase: false });
    const [first] = await db.task.findMany({ where: { phase: { projectId: p.id, code: 'P0' } } });
    if (!first) throw new Error('thiếu task P0');
    const dependent = await db.task.create({
      data: {
        phaseId: first.phaseId,
        title: 'Việc chờ phân tích xong',
        agentRole: 'ba',
        skill: 'req-clarify',
        dependsOn: { create: { dependsOnId: first.id } },
      },
    });
    const body = (await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(200))
      .body as StartBody;
    expect(body.queued).toContain(first.id);
    expect(body.waiting).toEqual([dependent.id]);
    expect((await db.task.findUniqueOrThrow({ where: { id: dependent.id } })).status).toBe('draft');
  });

  it('task bị request khác giành trước (409) → waiting; lỗi khác vẫn ném ra', async () => {
    const svc = app.get(TasksService);
    const p = await create({ startFirstPhase: false });
    const spy = vi
      .spyOn(svc, 'transition')
      .mockRejectedValueOnce(new ConflictException('đã đổi trạng thái'));
    const body = (await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(200))
      .body as StartBody;
    expect(body.waiting.length).toBeGreaterThan(0);

    const q = await create({ startFirstPhase: false });
    spy.mockRejectedValueOnce(new Error('db down'));
    await http().post(`/projects/${q.id}/start`).set(auth(pm)).expect(500);
    spy.mockRestore();
  });

  it('Run now đưa lại task PM yêu cầu sửa (changes_requested) vào hàng đợi ngay, không chờ rework-run 13:00', async () => {
    const p = await create({ startFirstPhase: false });
    const [first] = await db.task.findMany({ where: { phase: { projectId: p.id, code: 'P0' } } });
    if (!first) throw new Error('thiếu task P0');
    await db.task.update({
      where: { id: first.id },
      data: { status: 'changes_requested', attempt: 2 },
    });
    const body = (await http().post(`/projects/${p.id}/start`).set(auth(pm)).expect(200))
      .body as StartBody;
    expect(body.queued).toEqual([first.id]);
    const t = await db.task.findUniqueOrThrow({ where: { id: first.id } });
    expect(t.status).toBe('queued');
    expect(t.attempt).toBe(0); // requeue reset lượt như rework-run
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'project.start', entityId: p.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit.payload).toMatchObject({ queued: [first.id] });
  });
});
