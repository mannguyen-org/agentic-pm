/**
 * E2E SKL-05: runner gửi kết quả kiểm thiết kế (Mermaid render, Spectral) kèm
 * POST /runs/:id/complete → API ghi vào PR body và audit run.complete. Không đụng checklist G3 (3a).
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
const JWT = 'design-check-e2e-secret-'.repeat(2);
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

const OK = {
  diagrams: 6,
  rendered: 6,
  openapi: { path: 'docs/02-design/openapi.yaml', found: true, errors: 0, warnings: 2 },
  problems: [],
  warnings: [],
};

describe.skipIf(!dbUrl)('SKL-05 · kiểm thiết kế khi hoàn tất run system-design', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let seq = 0;
  const pulls = new FakePulls();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Task chuyển sang P2 với skill system-design, đang chạy, run đã mở và finish. */
  const finishedRun = async () => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `DC-${++seq}`, name: `Design ${seq}` })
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
      data: { phaseId: target.id, skill: 'system-design', agentRole: 'architect' },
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

  const complete = (runId: string, designCheck: unknown) =>
    http()
      .post(`/runs/${runId}/complete`)
      .set(auth(runner))
      .send({ result: { summary: 'Đã viết C4, ERD, OpenAPI' }, designCheck });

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

  it('DoD đạt: PR ghi ✅ render 6/6 và Spectral 0 error, audit run.complete có designCheck', async () => {
    const { runId, gateId } = await finishedRun();
    const before = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    const res = await complete(runId, OK).expect(200);
    expect((res.body as { taskStatus: string }).taskStatus).toBe('awaiting_review');
    const body = pulls.calls.at(-1)?.body ?? '';
    expect(body).toContain('## Kiểm thiết kế (Mermaid, OpenAPI)');
    expect(body).toContain('✅ 6/6 sơ đồ Mermaid render được');
    expect(body).toContain('Spectral 0 error, 2 warning');
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.complete', entityId: runId },
    });
    expect(audit.payload).toMatchObject({
      designCheck: { diagrams: 6, rendered: 6, openapiErrors: 0, passed: true },
    });
    // 3a: checklist G3 vẫn do PM tick tay.
    const after = await db.gate.findUniqueOrThrow({ where: { id: gateId } });
    expect(after.checklist).toEqual(before.checklist);
  });

  it('trượt: PR liệt kê sơ đồ lỗi và lỗi Spectral, audit passed=false', async () => {
    const { runId } = await finishedRun();
    await complete(runId, {
      ...OK,
      rendered: 5,
      openapi: { ...OK.openapi, errors: 1 },
      problems: [
        { path: 'docs/02-design/c4.md', message: 'sơ đồ ở dòng 12 không render được: Parse error' },
        { path: 'docs/02-design/openapi.yaml', message: 'dòng 8: [operation-operationId] x' },
      ],
    }).expect(200);
    const body = pulls.calls.at(-1)?.body ?? '';
    expect(body).toContain('❌ 5/6 sơ đồ Mermaid render được');
    expect(body).toContain('- `docs/02-design/c4.md`: sơ đồ ở dòng 12 không render được');
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.complete', entityId: runId },
    });
    expect(audit.payload).toMatchObject({ designCheck: { passed: false, openapiErrors: 1 } });
  });

  it('designCheck sai định dạng → 400, run chưa hoàn tất', async () => {
    const { runId } = await finishedRun();
    await complete(runId, { ...OK, rendered: 7 }).expect(400);
    const run = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.summary).toBeNull();
  });
});
