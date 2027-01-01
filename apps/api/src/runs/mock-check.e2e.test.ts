/**
 * E2E SKL-06: runner gửi kết quả kiểm mock UI (độ phủ story, ảnh chụp) kèm POST /runs/:id/complete
 * → API ghi PR body, audit run.complete, và tự tick mục G3 "mock_covers_stories" (3a).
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
const JWT = 'mock-check-e2e-secret-'.repeat(2);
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

const OK = {
  screens: 12,
  shots: 24,
  shotsOk: 24,
  storiesRequired: 9,
  storiesCovered: 9,
  diagrams: 2,
  rendered: 2,
  uncovered: [],
  problems: [],
  warnings: [],
};

describe.skipIf(!dbUrl)('SKL-06 · kiểm mock UI khi hoàn tất run ui-design', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let seq = 0;
  const pulls = new FakePulls();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Task chuyển sang P2 với skill ui-design, đang chạy, run đã mở và finish. */
  const finishedRun = async () => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `MC-${++seq}`, name: `Mock ${seq}` })
        .expect(201)
    ).body as { id: string };
    await db.project.update({
      where: { id: p.id },
      data: { repoUrl: `https://github.com/${ORG}/app` },
    });
    const target = await db.phase.findUniqueOrThrow({
      where: { projectId_code: { projectId: p.id, code: 'P2' } },
      include: { gate: true },
    });
    const task = await db.task.findFirstOrThrow({ where: { phase: { projectId: p.id } } });
    await db.task.update({
      where: { id: task.id },
      data: { phaseId: target.id, skill: 'ui-design', agentRole: 'designer' },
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

  const complete = (runId: string, mockCheck: unknown) =>
    http()
      .post(`/runs/${runId}/complete`)
      .set(auth(runner))
      .send({ result: { summary: 'Đã vẽ mock 12 màn hình' }, mockCheck });
  type Item = { key: string; checked: boolean; auto: boolean };
  const item = async (gateId: string) =>
    ((await db.gate.findUniqueOrThrow({ where: { id: gateId } })).checklist as Item[]).find(
      (i) => i.key === 'mock_covers_stories',
    );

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

  it('phủ đủ: PR ✅, audit run.complete có mockCheck, G3 mock_covers_stories được tick + audit', async () => {
    const { runId, gateId } = await finishedRun();
    expect(await item(gateId)).toMatchObject({ checked: false, auto: true });
    await complete(runId, OK).expect(200);
    const body = pulls.calls.at(-1)?.body ?? '';
    expect(body).toContain('## Kiểm mock UI');
    expect(body).toContain('✅ 9/9 story @must/@should có màn hình mock');
    expect(body).toContain('✅ 12 màn hình, chụp được 24/24 ảnh');
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.complete', entityId: runId },
    });
    expect(audit.payload).toMatchObject({
      mockCheck: { screens: 12, shotsOk: 24, storiesRequired: 9, storiesCovered: 9, passed: true },
    });
    expect(await item(gateId)).toMatchObject({ checked: true });
    const metrics = await db.auditLog.findFirstOrThrow({
      where: { action: 'gate.metrics', entityId: gateId },
    });
    expect(metrics.payload).toMatchObject({
      mockStoriesRequired: 9,
      mockStoriesUncovered: 0,
      runId,
    });
  });

  it('thiếu story: không tick, PR ghi rõ; lần chạy sau đủ thì tick', async () => {
    const { runId, gateId } = await finishedRun();
    await complete(runId, {
      ...OK,
      storiesCovered: 8,
      uncovered: ['docs/01-kickoff/stories/doi-tra.feature'],
      problems: [
        {
          path: 'docs/01-kickoff/stories/doi-tra.feature',
          message: 'story chưa có màn hình mock nào',
        },
      ],
    }).expect(200);
    expect(pulls.calls.at(-1)?.body).toContain(
      'Mục G3 "Mock UI phủ toàn bộ story" chưa được tick.',
    );
    expect(await item(gateId)).toMatchObject({ checked: false });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.complete', entityId: runId },
    });
    expect(audit.payload).toMatchObject({ mockCheck: { passed: false } });
  });

  it('ảnh chụp lỗi → không tick dù phủ đủ story', async () => {
    const { runId, gateId } = await finishedRun();
    await complete(runId, { ...OK, shotsOk: 23 }).expect(200);
    expect(await item(gateId)).toMatchObject({ checked: false });
  });

  it('dự án cũ (G3 lưu mục này auto=false) → chuyển sang auto và tick', async () => {
    const { runId, gateId } = await finishedRun();
    const gate = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    await db.gate.update({
      where: { id: gateId },
      data: {
        checklist: (gate.checklist as Item[]).map((i) =>
          i.key === 'mock_covers_stories' ? { ...i, auto: false } : i,
        ),
      },
    });
    await complete(runId, OK).expect(200);
    expect(await item(gateId)).toMatchObject({ checked: true, auto: true });
  });

  it('gate G3 đã quyết định (không open) → không đổi checklist', async () => {
    const { runId, gateId } = await finishedRun();
    await db.gate.update({ where: { id: gateId }, data: { status: 'approved' } });
    const before = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    await complete(runId, OK).expect(200);
    const after = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    expect(after.checklist).toEqual(before.checklist);
  });

  it('mockCheck sai định dạng → 400', async () => {
    const { runId } = await finishedRun();
    await complete(runId, { ...OK, shotsOk: 25 }).expect(400);
  });
});
