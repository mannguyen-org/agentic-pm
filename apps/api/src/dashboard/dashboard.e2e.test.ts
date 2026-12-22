/**
 * E2E UI-02 (Dashboard) trên Postgres thật.
 * DoD: số liệu khớp DB. Mỗi con số của GET /dashboard được so với một câu SQL độc lập
 * (ngày/tháng tính bằng AT TIME ZONE của Postgres, không dùng code của API).
 */
import {
  buildSchedule,
  gateOfPhase,
  localDay,
  type PhaseCode,
  type TaskState,
} from '@agentic-pm/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { seed } from '../db/seed.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'dashboard-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
};
const TZ = 'Asia/Ho_Chi_Minh';

interface DashboardBody {
  generatedAt: string;
  date: string;
  timeZone: string;
  kpis: {
    activeProjects: number;
    waitingOnCustomer: number;
    pending: { total: number; tasks: number; gates: number };
    runsToday: {
      total: number;
      succeeded: number;
      failed: number;
      running: number;
      cancelled: number;
    };
    cost: { today: number; month: number };
  };
  projects: Array<{
    id: string;
    code: string;
    status: string;
    currentPhase: string;
    customer: string | null;
    progress: number;
    pendingTasks: number;
    pendingGates: number;
    openBlockingQuestions: number;
  }>;
  inbox: { tasks: Array<{ id: string; projectCode: string }>; gates: Array<{ code: string }> };
  schedule: Array<{ job: string; state: string; runs: number | null }>;
}

describe.skipIf(!url)('UI-02 · dashboard', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let reporter = '';
  let runner = '';
  let body: DashboardBody;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const project = async (code: string) =>
    (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code, name: `Dự án ${code}` })
        .expect(201)
    ).body as { id: string };

  /** Đưa dự án tới phase `current`: các phase trước approved, phase hiện tại `status`. */
  const moveTo = async (
    projectId: string,
    current: PhaseCode,
    status: 'active' | 'awaiting_gate',
    tasks: TaskState[],
  ) => {
    const phases = await db.phase.findMany({ where: { projectId }, orderBy: { code: 'asc' } });
    for (const p of phases) {
      const s = p.code < current ? 'approved' : p.code === current ? status : 'pending';
      await db.phase.update({ where: { id: p.id }, data: { status: s } });
      if (p.code < current) {
        await db.task.updateMany({ where: { phaseId: p.id }, data: { status: 'approved' } });
        await db.gate.updateMany({ where: { phaseId: p.id }, data: { status: 'approved' } });
      }
    }
    await db.project.update({ where: { id: projectId }, data: { currentPhase: current } });
    const phase = phases.find((p) => p.code === current);
    if (!phase) throw new Error('thiếu phase');
    await db.task.deleteMany({ where: { phaseId: phase.id } });
    const ids: string[] = [];
    for (const [i, s] of tasks.entries()) {
      const t = await db.task.create({
        data: {
          phaseId: phase.id,
          title: `Task ${i}`,
          agentRole: 'developer',
          skill: 'x',
          status: s,
        },
      });
      ids.push(t.id);
    }
    return ids;
  };

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    reporter = await serviceBearer(db, 'reporter');
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(CONFIG));
    await app.init();

    const day = localDay(new Date());
    const a = await project('DASH-A');
    const b = await project('DASH-B');
    const c = await project('DASH-C');
    const d = await project('DASH-D');

    // A: 3 phase duyệt, P3 có 2/3 task approved (rejected không tính) → 45%
    const [aTask] = await moveTo(a.id, 'P3', 'active', [
      'approved',
      'approved',
      'awaiting_review',
      'rejected',
    ]);
    // B: P0, một task chờ duyệt, 2 câu hỏi blocking chưa trả lời (open + sent)
    await moveTo(b.id, 'P0', 'active', ['awaiting_review', 'running']);
    await db.question.createMany({
      data: [
        { projectId: b.id, text: 'q1', blocking: true, status: 'open' },
        { projectId: b.id, text: 'q2', blocking: true, status: 'sent' },
        { projectId: b.id, text: 'q3', blocking: true, status: 'answered' },
        { projectId: b.id, text: 'q4', blocking: false, status: 'open' },
      ],
    });
    // C: tạm dừng, P2 chờ gate
    await moveTo(c.id, 'P2', 'awaiting_gate', ['approved', 'approved']);
    await db.project.update({ where: { id: c.id }, data: { status: 'paused' } });
    // D: đã xong → không có trong bảng, nhưng run hôm nay vẫn tính
    const [dTask] = await moveTo(d.id, 'P7', 'active', ['approved']);
    await db.project.update({ where: { id: d.id }, data: { status: 'done' } });

    const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'developer' } });
    const run = (
      taskId: string | undefined,
      startedAt: Date,
      costUsd: number,
      exitStatus: 'success' | 'failed' | 'timeout' | 'cancelled' | 'budget_exceeded' | null,
    ) =>
      db.agentRun.create({
        data: {
          taskId: taskId ?? '',
          agentProfileId: profile.id,
          model: 'm',
          costUsd,
          startedAt,
          exitStatus,
          endedAt: exitStatus ? new Date(startedAt.getTime() + 60_000) : null,
        },
      });
    await run(aTask, day.at('09:00'), 1.25, 'success');
    await run(aTask, day.at('09:00'), 0.5, 'success');
    await run(aTask, day.at('09:00'), 0.3, 'failed');
    await run(aTask, day.at('09:00'), 0.2, 'timeout');
    await run(aTask, day.at('09:00'), 0.1, 'budget_exceeded');
    await run(dTask, day.at('09:30'), 2, 'success');
    await run(aTask, day.at('14:00'), 0.05, null);
    await run(aTask, day.at('14:00'), 0, 'cancelled');
    await run(aTask, new Date(day.dayStart.getTime() - 2 * 3600_000), 10, 'success'); // hôm qua
    await run(aTask, new Date(day.monthStart.getTime() - 24 * 3600_000), 100, 'success'); // tháng trước

    body = (await http().get('/dashboard').set(auth(pm)).expect(200)).body as DashboardBody;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  const sqlNumber = async (sql: string): Promise<number> => {
    const [row] = await db.$queryRawUnsafe<Array<{ n: unknown }>>(sql);
    return Number(row?.n ?? 0);
  };
  const TODAY = `(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
  const MONTH = `(date_trunc('month', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;

  it('KPI dự án khớp DB', async () => {
    expect(body.kpis.activeProjects).toBe(
      await sqlNumber(`SELECT count(*) n FROM project WHERE status = 'active'`),
    );
    expect(body.kpis.activeProjects).toBe(2);
    expect(body.kpis.waitingOnCustomer).toBe(
      await sqlNumber(
        `SELECT count(DISTINCT p.id) n FROM project p JOIN question q ON q.project_id = p.id
         WHERE p.status <> 'done' AND q.blocking AND q.status <> 'answered'`,
      ),
    );
    expect(body.kpis.waitingOnCustomer).toBe(1);
  });

  it('KPI chờ duyệt khớp DB và khớp GET /reviews', async () => {
    const tasks = await sqlNumber(`SELECT count(*) n FROM task WHERE status = 'awaiting_review'`);
    const gates = await sqlNumber(
      `SELECT count(*) n FROM gate g JOIN phase ph ON ph.id = g.phase_id
       WHERE g.status = 'open' AND ph.status = 'awaiting_gate'`,
    );
    expect(body.kpis.pending).toEqual({ total: tasks + gates, tasks, gates });
    expect(body.kpis.pending).toEqual({ total: 3, tasks: 2, gates: 1 });
    const inbox = (await http().get('/reviews').set(auth(pm)).expect(200)).body as {
      tasks: unknown[];
      gates: unknown[];
    };
    expect(inbox.tasks.length + inbox.gates.length).toBe(body.kpis.pending.total);
    expect(body.inbox.gates.map((g) => g.code)).toEqual([gateOfPhase('P2')]);
  });

  it('runs hôm nay theo giờ Việt Nam khớp DB', async () => {
    const where = `started_at >= ${TODAY}`;
    const r = body.kpis.runsToday;
    expect(r.total).toBe(await sqlNumber(`SELECT count(*) n FROM agent_run WHERE ${where}`));
    expect(r.running).toBe(
      await sqlNumber(`SELECT count(*) n FROM agent_run WHERE ${where} AND ended_at IS NULL`),
    );
    expect(r.succeeded).toBe(
      await sqlNumber(
        `SELECT count(*) n FROM agent_run WHERE ${where} AND exit_status = 'success'`,
      ),
    );
    expect(r.failed).toBe(
      await sqlNumber(
        `SELECT count(*) n FROM agent_run WHERE ${where}
         AND exit_status IN ('failed', 'timeout', 'budget_exceeded')`,
      ),
    );
    expect(r).toEqual({ total: 8, succeeded: 3, failed: 3, running: 1, cancelled: 1 });
  });

  it('chi phí hôm nay và tháng này khớp DB', async () => {
    expect(body.kpis.cost.today).toBe(
      await sqlNumber(
        `SELECT coalesce(sum(cost_usd), 0) n FROM agent_run WHERE started_at >= ${TODAY}`,
      ),
    );
    expect(body.kpis.cost.today).toBe(4.4);
    expect(body.kpis.cost.month).toBe(
      await sqlNumber(
        `SELECT coalesce(sum(cost_usd), 0) n FROM agent_run WHERE started_at >= ${MONTH}`,
      ),
    );
  });

  it('bảng dự án: chưa xong, có phase, %, số chờ duyệt, Q&A', async () => {
    const rows = Object.fromEntries(body.projects.map((p) => [p.code, p]));
    expect(Object.keys(rows).sort()).toEqual(['DASH-A', 'DASH-B', 'DASH-C']);
    expect(rows['DASH-A']).toMatchObject({
      currentPhase: 'P3',
      status: 'active',
      progress: 45,
      pendingTasks: 1,
      pendingGates: 0,
    });
    expect(rows['DASH-B']).toMatchObject({
      currentPhase: 'P0',
      progress: 0,
      pendingTasks: 1,
      openBlockingQuestions: 2,
    });
    expect(rows['DASH-C']).toMatchObject({ status: 'paused', progress: 37, pendingGates: 1 });
    for (const p of body.projects) {
      expect(p.pendingTasks).toBe(
        await sqlNumber(
          `SELECT count(*) n FROM task t JOIN phase ph ON ph.id = t.phase_id
           WHERE ph.project_id = '${p.id}' AND t.status = 'awaiting_review'`,
        ),
      );
    }
    // Dự án có việc chờ duyệt lên đầu
    expect(body.projects.at(-1)?.code).not.toBe('DASH-A');
  });

  it('lịch hôm nay: số run trong khung daily-run / rework-run', () => {
    expect(body.timeZone).toBe(TZ);
    expect(body.date).toBe(localDay(new Date(body.generatedAt)).date);
    const expected = buildSchedule(new Date(body.generatedAt), {
      'daily-run': { total: 6, running: 0 },
      'rework-run': { total: 2, running: 1 },
    });
    // SCH-01: chưa có job_execution nào hôm nay → execution null
    expect(body.schedule).toEqual(expected.map((e) => ({ ...e, execution: null })));
  });

  it('PM và reporter xem được; runner bị 403; chưa đăng nhập 401', async () => {
    await http().get('/dashboard').set(auth(reporter)).expect(200);
    await http().get('/dashboard').set(auth(runner)).expect(403);
    await http().get('/dashboard').expect(401);
  });
});
