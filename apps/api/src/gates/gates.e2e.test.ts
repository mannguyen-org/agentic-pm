/**
 * E2E API-05 (Phase & Gate engine) trên Postgres thật.
 * DoD: approve G1 sinh đúng task P1 theo template.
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
const JWT = 'gates-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
};

interface TaskBody {
  id: string;
  title: string;
  description: string;
  status: string;
  phase: string;
  agentRole: string;
  skill: string;
  allowedEvents: string[];
}
interface ChecklistEntry {
  key: string;
  item: string;
  checked: boolean;
  auto: boolean;
}
interface GateBody {
  id: string;
  code: string;
  phase: string;
  status: string;
  checklist: ChecklistEntry[];
  metrics: Record<string, unknown>;
  readiness: { ready: boolean; blockers: string[] };
}
interface ProjectBody {
  id: string;
  status: string;
  currentPhase: string;
  phases: Array<{ code: string; status: string; gate: { id: string; code: string } | null }>;
}

/** Số liệu làm mọi mục auto của mọi gate qua. */
const ALL_GREEN = {
  ciPassed: true,
  coverage: 91.5,
  reviewBlockers: 0,
  previewHealthy: true,
  e2ePassRate: 100,
  openCriticalHighBugs: 0,
  openCriticalHighVulns: 0,
  smokePassed: true,
  storiesTotal: 3,
  storiesWithoutAc: 0,
  mockStoriesRequired: 3,
  mockStoriesUncovered: 0,
};

describe.skipIf(!url)('API-05 · phase & gate engine', () => {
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
        .send({ code: `GATE-${++seq}`, name: 'Dự án gate' })
        .expect(201)
    ).body as ProjectBody;

  const project = async (id: string) =>
    (await http().get(`/projects/${id}`).set(auth(pm)).expect(200)).body as ProjectBody;

  const gateId = async (projectId: string, code: string) => {
    const p = await project(projectId);
    const g = p.phases.find((x) => x.gate?.code === code)?.gate;
    if (!g) throw new Error(`không có gate ${code}`);
    return g.id;
  };

  const gate = async (id: string, token = pm) =>
    (await http().get(`/gates/${id}`).set(auth(token)).expect(200)).body as GateBody;

  const tasksOf = async (projectId: string, phase?: string) => {
    const all = (await http().get(`/projects/${projectId}/tasks`).set(auth(pm)).expect(200))
      .body as TaskBody[];
    return phase ? all.filter((t) => t.phase === phase) : all;
  };

  const fire = (taskId: string, token: string, event: string) =>
    http().post(`/tasks/${taskId}/transitions`).set(auth(token)).send({ event }).expect(200);

  /** Chạy mọi task của phase tới approved (tôn trọng phụ thuộc: queue khi đã được phép). */
  const finishPhase = async (projectId: string, phase: string) => {
    for (let round = 0; round < 10; round++) {
      const tasks = await tasksOf(projectId, phase);
      if (tasks.every((t) => t.status === 'approved' || t.status === 'rejected')) return;
      for (const t of tasks) {
        if (t.status === 'draft' && t.allowedEvents.includes('queue')) {
          await fire(t.id, pm, 'queue');
          t.status = 'queued';
        }
        if (t.status === 'queued') {
          await fire(t.id, runner, 'start');
          await fire(t.id, runner, 'complete');
          await fire(t.id, pm, 'approve');
        }
      }
    }
    throw new Error(`phase ${phase} không xong`);
  };

  const tickManual = async (id: string) => {
    const g = await gate(id);
    for (const i of g.checklist.filter((x) => !x.auto)) {
      await http()
        .patch(`/gates/${id}/checklist`)
        .set(auth(pm))
        .send({ key: i.key, checked: true })
        .expect(200);
    }
  };

  const eventsOf = async (aggregateId: string) =>
    (await db.domainEvent.findMany({ where: { aggregateId }, orderBy: { id: 'asc' } })).map(
      (e) => e.type,
    );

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

  it('tạo dự án sinh task P0 theo template, đã queued (2a)', async () => {
    const p = await createProject();
    const tasks = await tasksOf(p.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      phase: 'P0',
      agentRole: 'analyst',
      skill: 'req-clarify',
      status: 'queued',
    });
    expect(await eventsOf(tasks[0]?.id ?? '')).toEqual(['task.created', 'task.queued']);
  });

  it('GET /gates/:id: checklist + readiness liệt kê lý do; reporter đọc được', async () => {
    const p = await createProject();
    const g = await gate(await gateId(p.id, 'G1'), reporter);
    expect(g).toMatchObject({ code: 'G1', phase: 'P0', status: 'open' });
    // Chưa có câu hỏi blocking nào → mục auto đã tick
    expect(g.checklist.find((i) => i.key === 'no_blocking_questions')?.checked).toBe(true);
    expect(g.readiness).toEqual({
      ready: false,
      blockers: [
        'phase_not_awaiting_gate',
        'checklist:scope_clear',
        'checklist:nfr_defined',
        'checklist:acceptance_criteria',
      ],
    });
    await http().get('/gates/00000000-0000-7000-8000-000000000000').set(auth(pm)).expect(404);
    await http()
      .post('/gates/00000000-0000-7000-8000-000000000000/approve')
      .set(auth(pm))
      .send({})
      .expect(404);
  });

  it('DoD: hoàn tất P0, approve G1 → P1 active, sinh đúng task ba/kickoff-docs', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    await finishPhase(p.id, 'P0');

    const after = await project(p.id);
    expect(after.phases[0]?.status).toBe('awaiting_gate');
    const p0 = await db.phase.findFirstOrThrow({ where: { projectId: p.id, code: 'P0' } });
    expect(await eventsOf(p0.id)).toEqual(['phase.awaiting_gate']);

    await tickManual(g1);
    expect((await gate(g1)).readiness).toEqual({ ready: true, blockers: [] });

    const res = await http()
      .post(`/gates/${g1}/approve`)
      .set(auth(pm))
      .send({ feedback: 'Yêu cầu đủ rõ' })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'approved' });

    const now = await project(p.id);
    expect(now.currentPhase).toBe('P1');
    expect(now.phases.slice(0, 3).map((x) => x.status)).toEqual(['approved', 'active', 'pending']);
    const p1 = await tasksOf(p.id, 'P1');
    expect(p1.map((t) => [t.agentRole, t.skill, t.status])).toEqual([
      ['ba', 'kickoff-docs', 'queued'],
    ]);

    const review = await db.review.findFirstOrThrow({ where: { gateId: g1 } });
    expect(review).toMatchObject({ decision: 'approve', feedback: 'Yêu cầu đủ rõ' });
    expect(review.reviewer).toMatch(/^pm:/);
    expect(await eventsOf(g1)).toEqual(['gate.approved']);
    const p1Phase = await db.phase.findFirstOrThrow({ where: { projectId: p.id, code: 'P1' } });
    expect(await eventsOf(p1Phase.id)).toEqual(['phase.started']);
    expect(await db.auditLog.count({ where: { action: 'gate.approve', entityId: g1 } })).toBe(1);

    // approve lần hai → 409
    const again = await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(409);
    expect(again.body.error.details).toContain('gate_not_open');
    // gate đã quyết định: không sửa checklist / số liệu được nữa
    await http()
      .patch(`/gates/${g1}/checklist`)
      .set(auth(pm))
      .send({ key: 'scope_clear', checked: false })
      .expect(409);
    await http()
      .post(`/gates/${g1}/metrics`)
      .set(auth(runner))
      .send({ ciPassed: true })
      .expect(409);
  });

  it('chưa đủ điều kiện → 409 kèm blockers; câu hỏi blocking chưa trả lời bỏ tick G1', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    const early = await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(409);
    expect(early.body.error.details).toContain('phase_not_awaiting_gate');

    const q = (
      await http()
        .post(`/projects/${p.id}/questions`)
        .set(auth(pm))
        .send({ text: 'Có SSO không?', blocking: true })
        .expect(201)
    ).body as { id: string };
    await finishPhase(p.id, 'P0');
    await tickManual(g1);
    const blocked = await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(409);
    expect(blocked.body.error.details).toEqual(['checklist:no_blocking_questions']);

    await http()
      .post(`/projects/${p.id}/questions/${q.id}/answer`)
      .set(auth(pm))
      .send({ answer: 'Có' })
      .expect(200);
    await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(200);
  });

  it('PATCH checklist: mục auto / key lạ → 400; chỉ PM; bỏ tick được', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    const patch = (body: Record<string, unknown>, token = pm) =>
      http().patch(`/gates/${g1}/checklist`).set(auth(token)).send(body);
    await patch({ key: 'no_blocking_questions', checked: true }).expect(400);
    await patch({ key: 'khong-co', checked: true }).expect(400);
    await patch({ key: 'scope_clear', checked: true }, runner).expect(403);
    const on = (await patch({ key: 'scope_clear', checked: true }).expect(200)).body as GateBody;
    expect(on.checklist.find((i) => i.key === 'scope_clear')?.checked).toBe(true);
    const off = (await patch({ key: 'scope_clear', checked: false }).expect(200)).body as GateBody;
    expect(off.checklist.find((i) => i.key === 'scope_clear')?.checked).toBe(false);
    expect(await db.auditLog.count({ where: { action: 'gate.checklist', entityId: g1 } })).toBe(2);
  });

  it('POST /gates/:id/metrics: runner/scheduler gửi số liệu, mục đo được tự tick', async () => {
    const p = await createProject();
    const g4 = await gateId(p.id, 'G4');
    await http()
      .post(`/gates/${g4}/metrics`)
      .set(auth(runner))
      .send({ ciPassed: true, coverage: 85 })
      .expect(200);
    const g = (
      await http()
        .post(`/gates/${g4}/metrics`)
        .set(auth(scheduler))
        .send({ reviewBlockers: 2 })
        .expect(200)
    ).body as GateBody;
    expect(g.metrics).toMatchObject({ ciPassed: true, coverage: 85, reviewBlockers: 2 });
    expect(
      Object.fromEntries(g.checklist.filter((i) => i.auto).map((i) => [i.key, i.checked])),
    ).toEqual({
      ci_green: true,
      coverage_80: true,
      no_review_blockers: false,
      preview_running: false,
    });
    await http().post(`/gates/${g4}/metrics`).set(auth(runner)).send({ coverage: 120 }).expect(400);
    await http().post(`/gates/${g4}/metrics`).set(auth(runner)).send({}).expect(400);
    await http()
      .post(`/gates/${g4}/metrics`)
      .set(auth(reporter))
      .send({ ciPassed: true })
      .expect(403);
  });

  it('request changes (3a): tạo task làm lại, phase quay lại active, rồi approve được', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    await finishPhase(p.id, 'P0');
    const [orig] = await tasksOf(p.id, 'P0');

    await http()
      .post(`/gates/${g1}/request-changes`)
      .set(auth(pm))
      .send({ taskIds: [orig?.id] })
      .expect(400);
    const other = await createProject();
    const [foreign] = await tasksOf(other.id, 'P0');
    await http()
      .post(`/gates/${g1}/request-changes`)
      .set(auth(pm))
      .send({ feedback: 'x', taskIds: [foreign?.id] })
      .expect(400);

    const res = await http()
      .post(`/gates/${g1}/request-changes`)
      .set(auth(pm))
      .send({ feedback: 'Thiếu NFR bảo mật', taskIds: [orig?.id] })
      .expect(200);
    expect(res.body.status).toBe('open');

    const tasks = await tasksOf(p.id, 'P0');
    expect(tasks).toHaveLength(2);
    const rework = tasks.find((t) => t.id !== orig?.id);
    expect(rework).toMatchObject({ agentRole: 'analyst', skill: 'req-clarify', status: 'queued' });
    expect(rework?.title).toMatch(/G1/);
    expect(rework?.description).toMatch(/Thiếu NFR bảo mật/);
    expect((await project(p.id)).phases[0]?.status).toBe('active');
    expect(
      await db.review.findFirst({ where: { gateId: g1, decision: 'changes' } }),
    ).not.toBeNull();
    expect(await eventsOf(g1)).toEqual(['gate.changes_requested']);

    await finishPhase(p.id, 'P0');
    await tickManual(g1);
    await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(200);
  });

  it('request changes với task chưa xong → 409', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    const [t] = await tasksOf(p.id, 'P0');
    await http()
      .post(`/gates/${g1}/request-changes`)
      .set(auth(pm))
      .send({ feedback: 'x', taskIds: [t?.id] })
      .expect(409);
  });

  it('reject (4a): No-Go → gate rejected, dự án paused; reopen → open, active', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    await http().post(`/gates/${g1}/reject`).set(auth(pm)).send({}).expect(400);
    const rej = await http()
      .post(`/gates/${g1}/reject`)
      .set(auth(pm))
      .send({ feedback: 'Khách dừng dự án' })
      .expect(200);
    expect(rej.body.status).toBe('rejected');
    expect((await project(p.id)).status).toBe('paused');
    await http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}).expect(409);
    await http().post(`/gates/${g1}/reject`).set(auth(pm)).send({ feedback: 'x' }).expect(409);

    const re = await http().post(`/gates/${g1}/reopen`).set(auth(pm)).send({}).expect(200);
    expect(re.body.status).toBe('open');
    expect((await project(p.id)).status).toBe('active');
    expect(await eventsOf(g1)).toEqual(['gate.rejected', 'gate.reopened']);
    await http().post(`/gates/${g1}/reopen`).set(auth(pm)).send({}).expect(409);
  });

  it('gate chỉ PM quyết định: runner/scheduler approve → 403', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    await http().post(`/gates/${g1}/approve`).set(auth(runner)).send({}).expect(403);
    await http().post(`/gates/${g1}/approve`).set(auth(scheduler)).send({}).expect(403);
  });

  it('hai PM approve cùng lúc → đúng một 200, chỉ sinh task P1 một lần', async () => {
    const p = await createProject();
    const g1 = await gateId(p.id, 'G1');
    await finishPhase(p.id, 'P0');
    await tickManual(g1);
    const [a, b] = await Promise.all([
      http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}),
      http().post(`/gates/${g1}/approve`).set(auth(pm)).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await tasksOf(p.id, 'P1')).toHaveLength(1);
  });

  it('đi hết vòng đời G1…G7: mỗi phase sinh đúng task template, kết thúc ở P7', async () => {
    const p = await createProject();
    const phases = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
    for (const [i, code] of ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'].entries()) {
      const id = await gateId(p.id, code);
      await finishPhase(p.id, phases[i] ?? '');
      await http().post(`/gates/${id}/metrics`).set(auth(runner)).send(ALL_GREEN).expect(200);
      await tickManual(id);
      await http().post(`/gates/${id}/approve`).set(auth(pm)).send({}).expect(200);
    }
    const end = await project(p.id);
    expect(end.currentPhase).toBe('P7');
    expect(end.phases.map((x) => x.status)).toEqual([...Array(7).fill('approved'), 'active']);
    const skills = (await tasksOf(p.id)).map((t) => `${t.phase}:${t.agentRole}:${t.skill}`);
    expect(skills).toEqual([
      'P0:analyst:req-clarify',
      'P1:ba:kickoff-docs',
      'P2:architect:system-design',
      'P2:designer:ui-design',
      'P2:security:threat-model',
      'P3:developer:tdd-implement',
      'P3:reviewer:code-review',
      'P4:tester:test-automation',
      'P4:tester:perf-test',
      'P5:security:security-review',
      'P5:sre:ops-readiness',
      'P6:release:release',
      'P7:sre:ops-monitor',
      'P7:reporter:ops-monitor',
    ]);
    // P7 không có gate: task xong cũng không chuyển awaiting_gate
    await finishPhase(p.id, 'P7');
    expect((await project(p.id)).phases[7]?.status).toBe('active');
  }, 60_000);
});
