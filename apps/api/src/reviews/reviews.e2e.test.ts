/**
 * E2E API-06 (Reviews, comments & feedback) trên Postgres thật.
 * DoD: rework job nhận đủ feedback của PM.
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

const url = process.env['DATABASE_URL'];
const JWT = 'reviews-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'),
};

interface TaskBody {
  id: string;
  status: string;
  phase: string;
  priority: string;
}
interface ReviewBody {
  id: string;
  decision: string;
  feedback: string | null;
  reviewer: string;
  comments: Array<{ body: string; artifactId: string | null; anchor: unknown }>;
}

describe.skipIf(!url)('API-06 · reviews, comments & feedback', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let scheduler = '';
  let runner = '';
  let reporter = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const createProject = async () =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `REV-${++seq}`, name: 'Dự án review' })
        .expect(201)
    ).body as { id: string; code: string };

  const fire = (id: string, token: string, event: string, extra: Record<string, unknown> = {}) =>
    http()
      .post(`/tasks/${id}/transitions`)
      .set(auth(token))
      .send({ event, ...extra });

  /** Dự án mới + task P0 (đã queued) chạy tới awaiting_review. */
  const taskAwaitingReview = async () => {
    const p = await createProject();
    const [t] = (await http().get(`/projects/${p.id}/tasks`).set(auth(pm)).expect(200))
      .body as TaskBody[];
    const id = t?.id ?? '';
    await fire(id, runner, 'start').expect(200);
    await fire(id, runner, 'complete').expect(200);
    return { project: p, taskId: id };
  };

  const artifact = (projectId: string, pathOrUri: string, version = 1) =>
    db.artifact.create({
      data: { projectId, type: 'doc', pathOrUri, version, checksum: 'a'.repeat(64) },
    });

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

  it('DoD: request changes kèm feedback + comment → rework job nhận đủ feedback', async () => {
    const { project, taskId } = await taskAwaitingReview();
    const doc = await artifact(project.id, 'requirements/analysis.md');
    const mock = await artifact(project.id, 'mock/login.html', 2);

    const res = await http()
      .post(`/tasks/${taskId}/request-changes`)
      .set(auth(pm))
      .send({
        feedback: 'Thiếu NFR bảo mật',
        comments: [
          { artifactId: doc.id, anchor: { line: 12 }, body: 'Ghi rõ SLA 99,9%' },
          { artifactId: doc.id, anchor: { from: 3, to: 8, quote: 'Phạm vi' }, body: 'Tách in/out' },
          {
            artifactId: mock.id,
            anchor: { region: { x: 10, y: 20, w: 30, h: 40 } },
            body: 'Nút đăng nhập quá nhỏ',
          },
        ],
      })
      .expect(200);
    expect(res.body.status).toBe('changes_requested');

    const review = await db.review.findFirstOrThrow({
      where: { taskId },
      include: { comments: true },
    });
    expect(review).toMatchObject({ decision: 'changes', feedback: 'Thiếu NFR bảo mật' });
    expect(review.reviewer).toMatch(/^pm:/);
    expect(review.comments).toHaveLength(3);
    const ev = await db.domainEvent.findFirstOrThrow({
      where: { aggregateId: taskId, type: 'task.changes_requested' },
    });
    expect(ev.payload).toMatchObject({ reviewId: review.id, comments: 3 });

    // Rework: scheduler requeue, runner chạy lại và lấy feedback cho lớp 5 của prompt
    await fire(taskId, scheduler, 'requeue').expect(200);
    await fire(taskId, runner, 'start').expect(200);
    const fb = await http().get(`/tasks/${taskId}/feedback`).set(auth(runner)).expect(200);
    for (const s of [
      'Thiếu NFR bảo mật',
      'Ghi rõ SLA 99,9%',
      'Tách in/out',
      'Nút đăng nhập quá nhỏ',
      '`requirements/analysis.md` (v1)',
      '`mock/login.html` (v2)',
      'dòng 12',
      'dòng 3–8',
      '> Phạm vi',
      'vùng x 10%, y 20%, rộng 30%, cao 40%',
    ]) {
      expect(fb.body.markdown).toContain(s);
    }
    expect(fb.body.reviews).toHaveLength(1);

    // Vòng 2 (2a): cả hai vòng, mới nhất trước
    await fire(taskId, runner, 'complete').expect(200);
    await http()
      .post(`/tasks/${taskId}/request-changes`)
      .set(auth(pm))
      .send({ comments: [{ body: 'Vẫn thiếu SLA' }] })
      .expect(200);
    const fb2 = (await http().get(`/tasks/${taskId}/feedback`).set(auth(runner)).expect(200)).body;
    expect(fb2.reviews).toHaveLength(2);
    expect(fb2.markdown.indexOf('Vẫn thiếu SLA')).toBeLessThan(
      fb2.markdown.indexOf('Thiếu NFR bảo mật'),
    );
    expect(fb2.markdown).toContain('Vòng 2 (mới nhất)');
  });

  it('task chưa có review → feedback rỗng; reporter không đọc được feedback', async () => {
    const { taskId } = await taskAwaitingReview();
    const fb = await http().get(`/tasks/${taskId}/feedback`).set(auth(scheduler)).expect(200);
    expect(fb.body).toEqual({ markdown: '', reviews: [] });
    await http().get(`/tasks/${taskId}/feedback`).set(auth(reporter)).expect(403);
    await http()
      .get('/tasks/00000000-0000-7000-8000-000000000000/feedback')
      .set(auth(pm))
      .expect(404);
  });

  it('kiểm dữ liệu: thiếu feedback, artifact dự án khác, anchor sai, reject thiếu lý do → 400', async () => {
    const { taskId } = await taskAwaitingReview();
    const other = await createProject();
    const foreign = await artifact(other.id, 'x.md');
    const rc = (body: Record<string, unknown>) =>
      http().post(`/tasks/${taskId}/request-changes`).set(auth(pm)).send(body);
    await rc({}).expect(400);
    await rc({ comments: [] }).expect(400);
    await rc({ comments: [{ artifactId: foreign.id, body: 'x' }] }).expect(400);
    await rc({ comments: [{ anchor: { from: 9, to: 2 }, body: 'x' }] }).expect(400);
    await rc({ comments: [{ anchor: { line: 3 }, body: '' }] }).expect(400);
    await http().post(`/tasks/${taskId}/reject`).set(auth(pm)).send({}).expect(400);
    // không đổi trạng thái, không ghi review
    expect((await db.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe(
      'awaiting_review',
    );
    expect(await db.review.count({ where: { taskId } })).toBe(0);
  });

  it('approve (feedback tuỳ chọn) và reject đều ghi review; sai trạng thái → 409', async () => {
    const a = await taskAwaitingReview();
    const ok = await http()
      .post(`/tasks/${a.taskId}/approve`)
      .set(auth(pm))
      .send({ feedback: 'Tốt', comments: [{ body: 'Giữ cấu trúc này' }] })
      .expect(200);
    expect(ok.body.status).toBe('approved');
    await http().post(`/tasks/${a.taskId}/approve`).set(auth(pm)).send({}).expect(409);

    const b = await taskAwaitingReview();
    await http()
      .post(`/tasks/${b.taskId}/reject`)
      .set(auth(pm))
      .send({ feedback: 'Khách bỏ yêu cầu này' })
      .expect(200);
    const hist = (await http().get(`/tasks/${b.taskId}/reviews`).set(auth(reporter)).expect(200))
      .body as ReviewBody[];
    expect(hist.map((r) => [r.decision, r.feedback])).toEqual([['reject', 'Khách bỏ yêu cầu này']]);

    const histA = (await http().get(`/tasks/${a.taskId}/reviews`).set(auth(pm)).expect(200))
      .body as ReviewBody[];
    expect(histA[0]).toMatchObject({ decision: 'approve', feedback: 'Tốt' });
    expect(histA[0]?.comments.map((c) => c.body)).toEqual(['Giữ cấu trúc này']);
    expect(await db.auditLog.count({ where: { action: 'task.review', entityId: a.taskId } })).toBe(
      1,
    );
  });

  it('chỉ PM duyệt: runner/scheduler → 403', async () => {
    const { taskId } = await taskAwaitingReview();
    await http().post(`/tasks/${taskId}/approve`).set(auth(runner)).send({}).expect(403);
    await http().post(`/tasks/${taskId}/approve`).set(auth(scheduler)).send({}).expect(403);
    await http()
      .post(`/tasks/${taskId}/request-changes`)
      .set(auth(runner))
      .send({ feedback: 'x' })
      .expect(403);
  });

  it('transitions (1a): approve qua transitions cũng ghi review; request_changes thiếu feedback → 400', async () => {
    const a = await taskAwaitingReview();
    await fire(a.taskId, pm, 'request_changes').expect(400);
    await fire(a.taskId, pm, 'request_changes', {
      comments: [{ anchor: { line: 1 }, body: 'Sửa tiêu đề' }],
    }).expect(200);
    const b = await taskAwaitingReview();
    await fire(b.taskId, pm, 'approve').expect(200);
    expect(await db.review.count({ where: { taskId: a.taskId, decision: 'changes' } })).toBe(1);
    expect(await db.review.count({ where: { taskId: b.taskId, decision: 'approve' } })).toBe(1);
    // feedback/comments chỉ đi với approve / request_changes / reject
    await fire(b.taskId, pm, 'queue', { feedback: 'x' }).expect(400);
  });

  it('Review Inbox: task awaiting_review sắp theo ưu tiên rồi thời gian chờ, kèm gate chờ duyệt', async () => {
    const p = await createProject();
    const mk = async (priority: string) => {
      const t = (
        await http()
          .post(`/projects/${p.id}/tasks`)
          .set(auth(pm))
          .send({ phase: 'P0', title: `Việc ${priority}`, agentRole: 'ba', skill: 'prd', priority })
          .expect(201)
      ).body as TaskBody;
      await fire(t.id, pm, 'queue').expect(200);
      await fire(t.id, runner, 'start').expect(200);
      await fire(t.id, runner, 'complete').expect(200);
      return t.id;
    };
    const low = await mk('low');
    const crit = await mk('critical');
    const high1 = await mk('high');
    const high2 = await mk('high');

    const inbox = await http().get('/reviews?status=pending').set(auth(pm)).expect(200);
    const mine = (inbox.body.tasks as Array<{ id: string; projectCode: string }>).filter(
      (t) => t.projectCode === p.code,
    );
    expect(mine.map((t) => t.id)).toEqual([crit, high1, high2, low]);
    expect(inbox.body.tasks[0]).toMatchObject({
      phase: 'P0',
      agentRole: expect.any(String),
      waitingSince: expect.any(String),
    });

    // Duyệt hết task của P0 → gate G1 vào inbox
    const all = (await http().get(`/projects/${p.id}/tasks`).set(auth(pm)).expect(200))
      .body as TaskBody[];
    for (const t of all) {
      if (t.status === 'queued') {
        await fire(t.id, runner, 'start').expect(200);
        await fire(t.id, runner, 'complete').expect(200);
      }
    }
    for (const id of [...all.map((t) => t.id)]) {
      await http().post(`/tasks/${id}/approve`).set(auth(pm)).send({}).expect(200);
    }
    const inbox2 = await http().get('/reviews').set(auth(pm)).expect(200);
    expect(
      (inbox2.body.tasks as Array<{ projectCode: string }>).filter((t) => t.projectCode === p.code),
    ).toEqual([]);
    const gates = (inbox2.body.gates as Array<{ projectCode: string; code: string }>).filter(
      (g) => g.projectCode === p.code,
    );
    expect(gates).toEqual([expect.objectContaining({ code: 'G1', phase: 'P0' })]);
    await http().get('/reviews?status=done').set(auth(pm)).expect(400);
    await http().get('/reviews').set(auth(runner)).expect(403);
  });

  it('DB: review phải gắn đúng một trong task / gate (CHECK)', async () => {
    await expect(
      db.review.create({ data: { decision: 'approve', reviewer: 'x' } }),
    ).rejects.toThrow();
  });
});
