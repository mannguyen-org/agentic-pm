/**
 * E2E REP-01 (báo cáo hằng ngày) trên Postgres thật.
 * DoD: Hermes đọc GET /reports/daily bằng token reporter, nhận JSON §13.1 kèm `text` soạn sẵn.
 */
import type { DailyReport, PhaseCode, TaskState } from '@agentic-pm/shared';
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
const JWT = 'reports-e2e-secret-'.repeat(3);
const CONSOLE = 'https://pm.example.test';
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
  CONSOLE_URL: CONSOLE,
  MONTHLY_BUDGET_USD: '400',
};

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

describe.skipIf(!url)('REP-01 · GET /reports/daily', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let reporter = '';
  let runner = '';
  let scheduler = '';
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const project = async (code: string, tokenBudget: number | null = null) => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code, name: `Dự án ${code}`, startFirstPhase: false })
        .expect(201)
    ).body as { id: string };
    await db.project.update({ where: { id: p.id }, data: { tokenBudget } });
    return p.id;
  };

  /** Đặt phase hiện tại và tạo task với trạng thái cho trước (tiêu đề = khoá). */
  const phaseWith = async (
    projectId: string,
    code: PhaseCode,
    status: 'active' | 'awaiting_gate',
    tasks: Array<[string, TaskState]>,
  ) => {
    const phases = await db.phase.findMany({ where: { projectId } });
    for (const p of phases) {
      await db.phase.update({
        where: { id: p.id },
        data: { status: p.code < code ? 'approved' : p.code === code ? status : 'pending' },
      });
    }
    await db.project.update({ where: { id: projectId }, data: { currentPhase: code } });
    const phase = phases.find((p) => p.code === code);
    if (!phase) throw new Error('thiếu phase');
    await db.task.deleteMany({ where: { phase: { projectId } } });
    for (const [title, s] of tasks) {
      const t = await db.task.create({
        data: { phaseId: phase.id, title, agentRole: 'developer', skill: 'x', status: s },
      });
      ids[title] = t.id;
    }
  };

  const run = async (title: string, over: Record<string, unknown>) => {
    const profile = await db.agentProfile.findFirstOrThrow();
    await db.agentRun.create({
      data: {
        taskId: ids[title] ?? '',
        agentProfileId: profile.id,
        model: 'm',
        endedAt: new Date(),
        exitStatus: 'success',
        ...over,
      },
    });
  };

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    reporter = await serviceBearer(db, 'reporter');
    runner = await serviceBearer(db, 'runner');
    scheduler = await serviceBearer(db, 'scheduler');
    app = await createApp(loadConfig(CONFIG));
    await app.init();

    // CRM: P3 đang chạy, 1 task duyệt hôm nay, 1 duyệt hôm qua, 1 đang chạy, 2 chờ duyệt
    const crm = await project('CRM-ACME');
    ids['crm'] = crm;
    await phaseWith(crm, 'P3', 'active', [
      ['US-03', 'approved'],
      ['US-01', 'approved'],
      ['US-05', 'running'],
      ['US-06', 'awaiting_review'],
      ['US-07', 'awaiting_review'],
    ]);
    await db.task.update({ where: { id: ids['US-01'] ?? '' }, data: { updatedAt: daysAgo(1) } });
    await run('US-03', { costUsd: 1.5, tokensIn: 100 });
    await run('US-05', { costUsd: 2, startedAt: daysAgo(40), endedAt: daysAgo(40) }); // tháng trước

    // BOOKING: P2 chờ gate G3
    const booking = await project('BOOKING-SPA');
    ids['booking'] = booking;
    await phaseWith(booking, 'P2', 'awaiting_gate', [['Kiến trúc', 'approved']]);
    await db.task.update({
      where: { id: ids['Kiến trúc'] ?? '' },
      data: { updatedAt: daysAgo(2) },
    });

    // HRM: P5, task bị chặn + task lỗi hết lượt, dùng 95% ngân sách token
    const hrm = await project('HRM-FPT', 1000);
    await phaseWith(hrm, 'P5', 'active', [
      ['Fix CVE', 'blocked'],
      ['Quét SCA', 'failed'],
    ]);
    await run('Quét SCA', { exitStatus: 'failed', tokensIn: 900, tokensOut: 50, costUsd: 0.4 });

    // KOI: P0, đợi khách 2 câu hỏi blocking (1 đã trả lời, 1 không blocking: không tính)
    const koi = await project('LANDING-KOI');
    await phaseWith(koi, 'P0', 'active', [['Phân tích', 'draft']]);
    await db.question.createMany({
      data: [
        { projectId: koi, text: 'q1', blocking: true, status: 'open' },
        { projectId: koi, text: 'q2', blocking: true, status: 'sent' },
        { projectId: koi, text: 'q3', blocking: true, status: 'answered' },
        { projectId: koi, text: 'q4', blocking: false, status: 'open' },
      ],
    });

    // OLD: tạm dừng; DONE: xong (không có trong báo cáo)
    const old = await project('OLD-PAUSED');
    await db.project.update({ where: { id: old }, data: { status: 'paused' } });
    const done = await project('DONE-X');
    await db.project.update({ where: { id: done }, data: { status: 'done' } });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  const get = async (token = reporter) =>
    (await http().get('/reports/daily').set(auth(token)).expect(200)).body as DailyReport;

  it('Hermes (reporter) nhận JSON §13.1: tổng số và dự án theo màu', async () => {
    const r = await get();
    expect(r.projects.map((p) => [p.code, p.health])).toEqual([
      ['HRM-FPT', 'red'],
      ['BOOKING-SPA', 'yellow'],
      ['CRM-ACME', 'yellow'],
      ['LANDING-KOI', 'white'],
      ['OLD-PAUSED', 'white'],
    ]);
    expect(r.totals).toMatchObject({
      active_projects: 4,
      pending_reviews: 3,
      runs: 2,
      failed_runs: 1,
      cost_today_usd: 1.9,
      cost_month_usd: 1.9,
      budget_month_usd: 400,
    });
    expect(r.console_url).toBe(`${CONSOLE}/inbox`);
    expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('chi tiết dự án: xong hôm nay, đang chạy, chờ duyệt có link, blocker', async () => {
    const r = await get();
    const crm = r.projects.find((p) => p.code === 'CRM-ACME');
    expect(crm).toMatchObject({
      phase: 'P3',
      done_today: ['US-03'],
      running: ['US-05'],
      cost_today_usd: 1.5,
      blockers: [],
    });
    expect(crm?.pending_review).toEqual([
      { type: 'task', ref: 'US-06', url: `${CONSOLE}/inbox/${ids['US-06']}` },
      { type: 'task', ref: 'US-07', url: `${CONSOLE}/inbox/${ids['US-07']}` },
    ]);
    expect(r.projects.find((p) => p.code === 'BOOKING-SPA')?.pending_review).toEqual([
      { type: 'gate', ref: 'G3', url: `${CONSOLE}/projects/${ids['booking']}` },
    ]);
    expect(r.projects.find((p) => p.code === 'BOOKING-SPA')?.done_today).toEqual([]);
    expect(r.projects.find((p) => p.code === 'HRM-FPT')?.blockers).toEqual([
      'Fix CVE bị chặn',
      'Quét SCA lỗi, hết lượt thử',
      'Đã dùng 95% ngân sách token',
    ]);
    expect(r.projects.find((p) => p.code === 'LANDING-KOI')?.blockers).toEqual([
      'Đợi khách trả lời 2 câu hỏi',
    ]);
  });

  it('text soạn sẵn cho Telegram: đúng khối đầu/cuối và từng dự án', async () => {
    const { text } = await get();
    expect(text.split('\n')[0]).toMatch(/^📊 Báo cáo tiến độ · \d{2}\/\d{2}\/\d{4}$/);
    expect(text).toContain('🔴 HRM-FPT · P5 Bảo mật & Vận hành');
    expect(text).toContain('⏳ Chờ anh: Gate G3');
    expect(text).toContain('✅ Xong: US-03');
    expect(text).toContain('⚪ LANDING-KOI · P0 Intake · đợi khách trả lời 2 câu hỏi');
    expect(text).toContain('⚪ OLD-PAUSED · P0 Intake · tạm dừng');
    expect(text).toContain('💰 Hôm nay: $1.9 · Tháng: $1.9 / $400');
    expect(text).toContain('🤖 2 run · 1 failed');
    expect(text.endsWith(`📥 Review Inbox: ${CONSOLE}/inbox`)).toBe(true);
    expect(text).not.toContain('DONE-X');
  });

  it('mỗi lần đọc ghi audit report.read; PM cũng xem được', async () => {
    const before = await db.auditLog.count({ where: { action: 'report.read' } });
    await get(reporter);
    await get(pm);
    const rows = await db.auditLog.findMany({
      where: { action: 'report.read' },
      orderBy: { createdAt: 'desc' },
      take: 2,
    });
    expect(await db.auditLog.count({ where: { action: 'report.read' } })).toBe(before + 2);
    expect(rows.map((r) => r.actor.split(':')[0]).sort()).toEqual(['pm', 'reporter']);
  });

  it('chỉ reporter và PM đọc được; chưa đăng nhập 401', async () => {
    await http().get('/reports/daily').set(auth(runner)).expect(403);
    await http().get('/reports/daily').set(auth(scheduler)).expect(403);
    await http().get('/reports/daily').expect(401);
  });
});
