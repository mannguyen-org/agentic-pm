/**
 * E2E API-04 (workflow engine: state machine Task) trên Postgres thật.
 * DoD: mọi transition không hợp lệ bị từ chối; mỗi chuyển trạng thái ghi domain event
 * trong cùng transaction (lựa chọn 1a).
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';
import { TasksService } from './tasks.service.js';

const url = process.env['DATABASE_URL'];
const JWT = 'tasks-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
};

interface TaskBody {
  id: string;
  status: string;
  attempt: number;
  lastFailure: string | null;
  phase: string;
  dependsOn: string[];
  allowedEvents: string[];
}

describe.skipIf(!url)('API-04 · state machine Task', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let scheduler = '';
  let runner = '';
  let reporter = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const createProject = async (body: Record<string, unknown> = {}) =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `TSK-${++seq}`, name: 'Dự án task', ...body })
        .expect(201)
    ).body as { id: string };

  const createTask = async (projectId: string, body: Record<string, unknown> = {}) =>
    (
      await http()
        .post(`/projects/${projectId}/tasks`)
        .set(auth(pm))
        .send({
          phase: 'P0',
          title: `Việc ${++seq}`,
          agentRole: 'analyst',
          skill: 'discovery',
          ...body,
        })
        .expect(201)
    ).body as TaskBody;

  const fire = (
    taskId: string,
    token: string,
    event: string,
    extra: Record<string, unknown> = {},
  ) =>
    http()
      .post(`/tasks/${taskId}/transitions`)
      .set(auth(token))
      .send({ event, ...extra });

  /** Đưa task tới trạng thái mong muốn qua API (không ghi DB trực tiếp). */
  const runToFailed = async (taskId: string) => {
    await fire(taskId, runner, 'start').expect(200);
    return (await fire(taskId, runner, 'fail', { reason: 'failed' }).expect(200)).body as TaskBody;
  };

  const eventsOf = async (taskId: string) =>
    (
      await db.domainEvent.findMany({
        where: { aggregateId: taskId },
        orderBy: { id: 'asc' },
      })
    ).map((e) => e.type);

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    scheduler = await serviceBearer(db, 'scheduler');
    runner = await serviceBearer(db, 'runner');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig(CONFIG));
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  describe('tạo và đọc task', () => {
    it('POST /projects/:id/tasks → 201 draft, attempt 0, ghi task.created + audit', async () => {
      const p = await createProject();
      const t = await createTask(p.id, { title: 'Phỏng vấn khách', priority: 'high' });
      expect(t).toMatchObject({
        status: 'draft',
        attempt: 0,
        lastFailure: null,
        phase: 'P0',
        priority: 'high',
        dependsOn: [],
        allowedEvents: ['queue'],
      });
      expect(await eventsOf(t.id)).toEqual(['task.created']);
      const ev = await db.domainEvent.findFirstOrThrow({ where: { aggregateId: t.id } });
      expect(ev).toMatchObject({ aggregateType: 'task', projectId: p.id, publishedAt: null });
      expect(ev.actor).toMatch(/^pm:/);
      const audit = await db.auditLog.findFirst({
        where: { action: 'task.create', entityId: t.id },
      });
      expect(audit).not.toBeNull();
    });

    it('tạo task trong phase chưa active (P1 pending) → 409', async () => {
      const p = await createProject();
      const res = await http()
        .post(`/projects/${p.id}/tasks`)
        .set(auth(pm))
        .send({ phase: 'P1', title: 'Sớm quá', agentRole: 'ba', skill: 'prd' })
        .expect(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    it('body sai → 400; dự án không tồn tại → 404', async () => {
      const p = await createProject();
      await http()
        .post(`/projects/${p.id}/tasks`)
        .set(auth(pm))
        .send({ phase: 'P9', title: '', agentRole: 'hacker', skill: 'x' })
        .expect(400);
      await http()
        .post('/projects/00000000-0000-7000-8000-000000000000/tasks')
        .set(auth(pm))
        .send({ phase: 'P0', title: 'x', agentRole: 'ba', skill: 'prd' })
        .expect(404);
    });

    it('phụ thuộc phải cùng dự án → 400', async () => {
      const p1 = await createProject();
      const p2 = await createProject();
      const other = await createTask(p2.id);
      await http()
        .post(`/projects/${p1.id}/tasks`)
        .set(auth(pm))
        .send({ phase: 'P0', title: 'x', agentRole: 'ba', skill: 'prd', dependsOn: [other.id] })
        .expect(400);
    });

    it('GET danh sách + chi tiết; reporter đọc được, allowedEvents theo role người gọi', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      const list = await http().get(`/projects/${p.id}/tasks`).set(auth(reporter)).expect(200);
      expect(list.body.map((x: TaskBody) => x.id)).toContain(t.id);
      expect(list.body).toHaveLength(2); // + task P0 sinh từ template (API-05)
      const asReporter = await http().get(`/tasks/${t.id}`).set(auth(reporter)).expect(200);
      expect(asReporter.body.allowedEvents).toEqual([]);
      const asScheduler = await http().get(`/tasks/${t.id}`).set(auth(scheduler)).expect(200);
      expect(asScheduler.body.allowedEvents).toEqual(['queue']);
      await http().get('/tasks/00000000-0000-7000-8000-000000000000').set(auth(pm)).expect(404);
    });

    it('PATCH chỉ khi draft; dependsOn tạo vòng → 409', async () => {
      const p = await createProject();
      const a = await createTask(p.id);
      const b = await createTask(p.id, { dependsOn: [a.id] });
      expect(b.dependsOn).toEqual([a.id]);
      const res = await http()
        .patch(`/tasks/${a.id}`)
        .set(auth(pm))
        .send({ dependsOn: [b.id] })
        .expect(409);
      expect(res.body.error.message).toMatch(/vòng/);
      await http()
        .patch(`/tasks/${a.id}`)
        .set(auth(pm))
        .send({ dependsOn: [a.id] })
        .expect(409);
      const ok = await http()
        .patch(`/tasks/${b.id}`)
        .set(auth(pm))
        .send({ title: 'Đổi tên', dependsOn: [] })
        .expect(200);
      expect(ok.body).toMatchObject({ title: 'Đổi tên', dependsOn: [] });
      const relinked = await http()
        .patch(`/tasks/${b.id}`)
        .set(auth(pm))
        .send({ dependsOn: [a.id] })
        .expect(200);
      expect(relinked.body.dependsOn).toEqual([a.id]);
      const low = await http()
        .patch(`/tasks/${b.id}`)
        .set(auth(pm))
        .send({ priority: 'low' })
        .expect(200);
      expect(low.body).toMatchObject({ priority: 'low', dependsOn: [a.id] });
      await fire(a.id, pm, 'queue').expect(200);
      await http().patch(`/tasks/${a.id}`).set(auth(pm)).send({ title: 'muộn' }).expect(409);
    });
  });

  describe('transition', () => {
    it('DoD: luồng chuẩn draft → queued → running → awaiting_review → approved, đủ domain event', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      expect((await fire(t.id, pm, 'queue').expect(200)).body.status).toBe('queued');
      const started = (await fire(t.id, runner, 'start').expect(200)).body as TaskBody;
      expect(started).toMatchObject({ status: 'running', attempt: 1 });
      await fire(t.id, runner, 'complete').expect(200);
      const done = (await fire(t.id, pm, 'approve').expect(200)).body as TaskBody;
      expect(done).toMatchObject({ status: 'approved', allowedEvents: [] });
      expect(await eventsOf(t.id)).toEqual([
        'task.created',
        'task.queued',
        'run.started',
        'run.completed',
        'task.approved',
      ]);
      const last = await db.domainEvent.findFirstOrThrow({
        where: { aggregateId: t.id, type: 'task.approved' },
      });
      expect(last.payload).toMatchObject({
        from: 'awaiting_review',
        to: 'approved',
        event: 'approve',
      });
      expect(
        await db.auditLog.count({ where: { action: 'task.transition', entityId: t.id } }),
      ).toBe(4);
    });

    it('DoD: transition không hợp lệ → 409, trạng thái không đổi, không ghi event', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      const res = await fire(t.id, pm, 'approve').expect(409);
      expect(res.body.error.code).toBe('CONFLICT');
      expect(res.body.error.message).toMatch(/draft/);
      await fire(t.id, pm, 'nonsense').expect(400);
      const after = await db.task.findUniqueOrThrow({ where: { id: t.id } });
      expect(after.status).toBe('draft');
      expect(await eventsOf(t.id)).toEqual(['task.created']);
    });

    it('sai role → 403 (runner queue, PM start); reporter không ghi được', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      await fire(t.id, runner, 'queue').expect(403);
      await fire(t.id, reporter, 'queue').expect(403);
      await fire(t.id, scheduler, 'queue').expect(200);
      await fire(t.id, pm, 'start').expect(403);
    });

    it('guard phụ thuộc: chưa approved → 409 kèm tên guard', async () => {
      const p = await createProject();
      const a = await createTask(p.id);
      const b = await createTask(p.id, { dependsOn: [a.id] });
      const res = await fire(b.id, pm, 'queue').expect(409);
      expect(res.body.error.details).toEqual(['dependencies_approved']);
      await fire(a.id, pm, 'queue').expect(200);
      await fire(a.id, runner, 'start').expect(200);
      await fire(a.id, runner, 'complete').expect(200);
      await fire(a.id, pm, 'approve').expect(200);
      await fire(b.id, pm, 'queue').expect(200);
    });

    it('guard phase: phase đã sang awaiting_gate → không queue được', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      await db.phase.updateMany({
        where: { projectId: p.id, code: 'P0' },
        data: { status: 'awaiting_gate' },
      });
      const res = await fire(t.id, pm, 'queue').expect(409);
      expect(res.body.error.details).toEqual(['phase_active']);
    });

    it('fail cần lý do hợp lệ; retry tối đa 2 lần rồi block; unblock đặt lại attempt (3a)', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      await fire(t.id, pm, 'queue').expect(200);
      await fire(t.id, runner, 'start').expect(200);
      await fire(t.id, runner, 'fail').expect(400);
      await fire(t.id, runner, 'fail', { reason: 'cancelled' }).expect(400);
      const f1 = (await fire(t.id, runner, 'fail', { reason: 'timeout' }).expect(200))
        .body as TaskBody;
      expect(f1).toMatchObject({ status: 'failed', attempt: 1, lastFailure: 'timeout' });
      await fire(t.id, scheduler, 'block').expect(409);
      await fire(t.id, scheduler, 'retry').expect(200);
      await runToFailed(t.id);
      await fire(t.id, scheduler, 'retry').expect(200);
      const f3 = await runToFailed(t.id);
      expect(f3.attempt).toBe(3);
      const r = await fire(t.id, scheduler, 'retry').expect(409);
      expect(r.body.error.details).toEqual(['retries_left']);
      expect((await fire(t.id, scheduler, 'block').expect(200)).body.status).toBe('blocked');
      const unblocked = (await fire(t.id, pm, 'unblock').expect(200)).body as TaskBody;
      expect(unblocked).toMatchObject({ status: 'queued', attempt: 0, lastFailure: null });
      expect((await eventsOf(t.id)).filter((e) => e === 'task.blocked')).toHaveLength(1);
    });

    it('request_changes → requeue đặt lại attempt; reject là trạng thái cuối', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      await fire(t.id, pm, 'queue').expect(200);
      await fire(t.id, runner, 'start').expect(200);
      await fire(t.id, runner, 'complete').expect(200);
      // API-06 (1a): request_changes / reject qua transitions cũng cần feedback
      await fire(t.id, pm, 'request_changes').expect(400);
      await fire(t.id, pm, 'request_changes', { feedback: 'Thiếu NFR' }).expect(200);
      const rq = (await fire(t.id, scheduler, 'requeue').expect(200)).body as TaskBody;
      expect(rq).toMatchObject({ status: 'queued', attempt: 0 });
      await fire(t.id, runner, 'start').expect(200);
      await fire(t.id, runner, 'complete').expect(200);
      await fire(t.id, pm, 'reject').expect(400);
      const rejected = await fire(t.id, pm, 'reject', { feedback: 'Không cần nữa' }).expect(200);
      expect(rejected.body.status).toBe('rejected');
      expect(await db.review.count({ where: { taskId: t.id } })).toBe(2);
      await fire(t.id, pm, 'requeue').expect(409);
    });

    it('guard ngân sách dự án (4a): dùng hết tokenBudget → không queue; null = không giới hạn', async () => {
      const p = await createProject({ tokenBudget: 1000 });
      const a = await createTask(p.id);
      const b = await createTask(p.id);
      await fire(a.id, pm, 'queue').expect(200);
      await fire(a.id, runner, 'start').expect(200);
      const profile = await db.agentProfile.upsert({
        where: { role: 'analyst' },
        update: {},
        create: {
          role: 'analyst',
          name: 'Analyst',
          model: 'm',
          allowedTools: [],
          maxTurns: 1,
          budgetTokens: 1,
        },
      });
      await db.agentRun.create({
        data: {
          taskId: a.id,
          agentProfileId: profile.id,
          model: 'm',
          tokensIn: 600,
          tokensOut: 400,
        },
      });
      const res = await fire(b.id, pm, 'queue').expect(409);
      expect(res.body.error.details).toEqual(['budget_available']);
      await http().patch(`/projects/${p.id}`).set(auth(pm)).send({ tokenBudget: null }).expect(200);
      await fire(b.id, pm, 'queue').expect(200);
    });

    it('hai runner cùng start một task → đúng một 200, một 409 (khoá lạc quan)', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      await fire(t.id, pm, 'queue').expect(200);
      const [r1, r2] = await Promise.all([
        fire(t.id, runner, 'start'),
        fire(t.id, runner, 'start'),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const after = await db.task.findUniqueOrThrow({ where: { id: t.id } });
      expect(after).toMatchObject({ status: 'running', attempt: 1 });
      expect((await eventsOf(t.id)).filter((e) => e === 'run.started')).toHaveLength(1);
    });

    it('service tự chặn vai trò chỉ đọc (phòng khi route bị cấu hình sai)', async () => {
      const p = await createProject();
      const t = await createTask(p.id);
      const svc = app.get(TasksService);
      await expect(
        svc.transition(
          t.id,
          { event: 'queue' },
          { kind: 'service', id: 'x', role: 'reporter', name: 'r' },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('task không tồn tại → 404', async () => {
      await fire('00000000-0000-7000-8000-000000000000', pm, 'queue').expect(404);
    });
  });
});
