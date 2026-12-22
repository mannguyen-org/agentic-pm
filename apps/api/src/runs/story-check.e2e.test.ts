/**
 * E2E SKL-03: runner gửi kết quả kiểm story Gherkin kèm POST /runs/:id/complete →
 * API tự tick G2 "stories_gherkin" (đủ AC) hoặc để trống (thiếu), ghi vào PR body và audit.
 * DoD: 100% story có Given/When/Then mới tick được mục G2.
 */
import type { INestApplication } from '@nestjs/common';
import type { PullRequests } from '@agentic-pm/github-app';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { FakeStorage, pmBearer, serviceBearer } from '../test/helpers.js';

const dbUrl = process.env['DATABASE_URL'];
const JWT = 'story-check-e2e-secret-'.repeat(2);
const ORG = 'acme-org';

class FakePulls implements PullRequests {
  files() {
    return Promise.resolve({ files: [], truncated: false });
  }
  readonly calls: Array<Parameters<PullRequests['ensure']>[0]> = [];
  ensure(o: Parameters<PullRequests['ensure']>[0]) {
    this.calls.push(o);
    return Promise.resolve({
      url: `https://github.com/${ORG}/app/pull/1`,
      number: 1,
      created: true,
    });
  }
}

type Checklist = Array<{ key: string; checked: boolean; auto: boolean }>;

describe.skipIf(!dbUrl)('SKL-03 · kiểm story khi hoàn tất run → gate G2', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let seq = 0;
  const pulls = new FakePulls();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Dự án có repo, một task chuyển sang phase `phase` rồi chạy, run đã mở và đã finish. */
  const finishedRun = async (phase: 'P0' | 'P1') => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `SC-${++seq}`, name: `Story ${seq}` })
        .expect(201)
    ).body as { id: string };
    await db.project.update({
      where: { id: p.id },
      data: { repoUrl: `https://github.com/${ORG}/app` },
    });
    const target = await db.phase.findUniqueOrThrow({
      where: { projectId_code: { projectId: p.id, code: phase } },
      include: { gate: true },
    });
    const task = await db.task.findFirstOrThrow({ where: { phase: { projectId: p.id } } });
    await db.task.update({
      where: { id: task.id },
      data: { phaseId: target.id, skill: 'kickoff-docs' },
    });
    await http()
      .post(`/tasks/${task.id}/transitions`)
      .set(auth(runner))
      .send({ event: 'start' })
      .expect(200);
    const { runId } = (
      await http().post(`/tasks/${task.id}/runs`).set(auth(runner)).send({}).expect(201)
    ).body as { runId: string };
    await http()
      .post(`/runs/${runId}/finish`)
      .set(auth(runner))
      .send({ exitStatus: 'success', tokensIn: 10, tokensOut: 5, costUsd: 0.01 })
      .expect(200);
    return { runId, gateId: target.gate?.id ?? '' };
  };

  const complete = (runId: string, storyCheck: unknown) =>
    http()
      .post(`/runs/${runId}/complete`)
      .set(auth(runner))
      .send({ result: { summary: 'Đã viết charter, PRD, story' }, storyCheck });

  const gateState = async (id: string) => {
    const g = await db.gate.findUniqueOrThrow({ where: { id } });
    const item = (g.checklist as Checklist).find((i) => i.key === 'stories_gherkin');
    return { item, metrics: g.metrics as Record<string, unknown> };
  };

  beforeAll(async () => {
    await resetDatabase(dbUrl ?? '');
    db = createPrismaClient(dbUrl ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(
      loadConfig({
        DATABASE_URL: dbUrl,
        LOG_LEVEL: 'silent',
        JWT_SECRET: JWT,
        AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
        GITHUB_ORG: ORG,
      }),
      { storage: new FakeStorage(), pullRequests: pulls },
    );
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD: mọi story đủ Given/When/Then → G2 tự tick, PR ghi ✅, audit gate.metrics', async () => {
    const { runId, gateId } = await finishedRun('P1');
    expect((await gateState(gateId)).item).toMatchObject({ checked: false, auto: true });
    const res = await complete(runId, { total: 3, withAc: 3, problems: [], warnings: [] }).expect(
      200,
    );
    expect((res.body as { taskStatus: string }).taskStatus).toBe('awaiting_review');

    const g = await gateState(gateId);
    expect(g.item?.checked).toBe(true);
    expect(g.metrics).toMatchObject({ storiesTotal: 3, storiesWithoutAc: 0 });
    expect(pulls.calls.at(-1)?.body).toContain('✅ 3/3 story có acceptance criteria');
    const audit = await db.auditLog.findFirst({
      where: { action: 'gate.metrics', entityId: gateId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.payload).toMatchObject({ storiesTotal: 3, storiesWithoutAc: 0, runId });
  });

  it('có story thiếu AC → G2 không tick (bỏ tick nếu trước đó đã tick), PR liệt kê lỗi', async () => {
    const { runId, gateId } = await finishedRun('P1');
    await db.gate.update({
      where: { id: gateId },
      data: {
        checklist: (
          (await db.gate.findUniqueOrThrow({ where: { id: gateId } })).checklist as Checklist
        ).map((i) => (i.key === 'stories_gherkin' ? { ...i, checked: true } : i)),
      },
    });
    await complete(runId, {
      total: 2,
      withAc: 1,
      problems: [
        { path: 'docs/01-kickoff/stories/b.feature', message: 'Scenario "s" (dòng 2) thiếu Then' },
      ],
      warnings: [],
    }).expect(200);
    const g = await gateState(gateId);
    expect(g.item?.checked).toBe(false);
    expect(g.metrics).toMatchObject({ storiesTotal: 2, storiesWithoutAc: 1 });
    expect(pulls.calls.at(-1)?.body).toContain('❌ 1/2 story');
    expect(pulls.calls.at(-1)?.body).toContain('`docs/01-kickoff/stories/b.feature`: Scenario "s"');
  });

  it('task ở phase không có mục stories_gherkin (P0/G1) → không đụng gate, PR vẫn có mục kiểm', async () => {
    const { runId, gateId } = await finishedRun('P0');
    await complete(runId, { total: 1, withAc: 1, problems: [], warnings: [] }).expect(200);
    const g = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    expect(g.metrics).not.toHaveProperty('storiesTotal');
    expect(pulls.calls.at(-1)?.body).toContain('## Kiểm story (Gherkin)');
  });

  it('storyCheck sai định dạng → 400, run chưa hoàn tất', async () => {
    const { runId } = await finishedRun('P1');
    await complete(runId, { total: 1, withAc: 2, problems: [], warnings: [] }).expect(400);
    const run = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.summary).toBeNull();
  });

  it('POST /gates/:id/metrics nhận số liệu story (PM/scheduler gửi tay)', async () => {
    const { gateId } = await finishedRun('P1');
    await http()
      .post(`/gates/${gateId}/metrics`)
      .set(auth(pm))
      .send({ storiesTotal: 4, storiesWithoutAc: 0 })
      .expect(200);
    expect((await gateState(gateId)).item?.checked).toBe(true);
  });
});
