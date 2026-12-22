/**
 * E2E RUN-04: runner upload artifact (URL ký sẵn, 2a), báo hoàn tất → API mở PR (1a), ghi artifact
 * có version + checksum, tạo câu hỏi cho PM (4a), task → awaiting_review.
 * DoD: run hoàn tất có PR + artifact + chi phí.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { GitHubAppError, type PullRequests } from '@agentic-pm/github-app';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { FakeStorage, pmBearer, serviceBearer } from '../test/helpers.js';

const dbUrl = process.env['DATABASE_URL'];
const JWT = 'run-results-e2e-secret-'.repeat(2);
const ORG = 'acme-org';
const BASE = {
  DATABASE_URL: dbUrl,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'),
};

type Mode = 'ok' | 'no_commits' | 'error' | 'crash';

/** GitHub giả: PR thứ hai cho cùng branch → created = false (rework). */
class FakePulls implements PullRequests {
  files() {
    return Promise.resolve({ files: [], truncated: false });
  }
  mode: Mode = 'ok';
  readonly calls: Array<Parameters<PullRequests['ensure']>[0]> = [];
  private readonly prs = new Map<string, number>();
  ensure(o: Parameters<PullRequests['ensure']>[0]) {
    this.calls.push(o);
    if (this.mode === 'no_commits') {
      return Promise.reject(
        new GitHubAppError(
          'GitHub POST /repos/acme-org/app/pulls → 422: {"message":"Validation Failed","errors":[{"message":"No commits between main and agent/x"}]}',
          422,
        ),
      );
    }
    if (this.mode === 'crash') return Promise.reject(new Error('mạng hỏng'));
    if (this.mode === 'error') {
      return Promise.reject(new GitHubAppError('GitHub POST /pulls → 500: boom', 500));
    }
    const existing = this.prs.get(o.head);
    const number = existing ?? this.prs.size + 1;
    this.prs.set(o.head, number);
    return Promise.resolve({
      url: `https://github.com/${ORG}/app/pull/${number}`,
      number,
      created: existing === undefined,
    });
  }
}

describe.skipIf(!dbUrl)('RUN-04 · kết quả run: artifact, PR, hoàn tất', () => {
  let app: INestApplication;
  let bare: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let reporter = '';
  let seq = 0;
  const storage = new FakeStorage();
  const pulls = new FakePulls();
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Dự án có repo, task P0 đang chạy, run đã mở. */
  const openRun = async (repoUrl: string | null = `https://github.com/${ORG}/app`) => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `RR-${++seq}`, name: `Kết quả ${seq}` })
        .expect(201)
    ).body as { id: string };
    await db.project.update({ where: { id: p.id }, data: { repoUrl } });
    const tasks = await db.task.findMany({
      where: { phase: { projectId: p.id } },
      orderBy: { createdAt: 'asc' },
    });
    const taskId = tasks[0]?.id ?? '';
    await http()
      .post(`/tasks/${taskId}/transitions`)
      .set(auth(runner))
      .send({ event: 'start' })
      .expect(200);
    const { runId } = (
      await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(201)
    ).body as { runId: string };
    return { projectId: p.id, taskId, runId, tasks };
  };

  const upload = async (
    runId: string,
    files: Array<{ path: string; type: string; body: string }>,
  ) => {
    const res = await http()
      .post(`/runs/${runId}/artifacts`)
      .set(auth(runner))
      .send({ files: files.map((f) => ({ path: f.path, type: f.type, size: f.body.length })) })
      .expect(200);
    const { uploads } = res.body as {
      uploads: Array<{ path: string; url: string; contentType: string }>;
    };
    for (const u of uploads) {
      const f = files.find((x) => x.path === u.path);
      storage.putFromUrl(u.url, Buffer.from(f?.body ?? ''), u.contentType);
    }
    return uploads;
  };

  const finish = (runId: string, exitStatus = 'success') =>
    http()
      .post(`/runs/${runId}/finish`)
      .set(auth(runner))
      .send({ exitStatus, tokensIn: 1200, tokensOut: 300, costUsd: 0.0456 });

  const complete = (runId: string, result: Record<string, unknown>, token = runner) =>
    http().post(`/runs/${runId}/complete`).set(auth(token)).send({ result });

  beforeAll(async () => {
    await resetDatabase(dbUrl ?? '');
    db = createPrismaClient(dbUrl ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig({ ...BASE, GITHUB_ORG: ORG }), {
      storage,
      pullRequests: pulls,
    });
    await app.init();
    // Không có GitHub App và kho file (preview).
    bare = await createApp(loadConfig(BASE));
    await bare.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await bare?.close();
    await db?.$disconnect();
  });

  it('DoD: upload artifact → finish → complete: có PR, artifact, chi phí; task awaiting_review', async () => {
    pulls.mode = 'ok';
    const { projectId, taskId, runId } = await openRun();
    const uploads = await upload(runId, [
      { path: 'docs/prd.md', type: 'doc', body: '# PRD' },
      { path: 'flow.mmd', type: 'diagram', body: 'graph TD; A-->B' },
    ]);
    expect(uploads.map((u) => u.contentType)).toEqual(['text/markdown', 'text/plain']);
    expect(uploads[0]?.url).toContain(`projects/${projectId}/runs/${runId}/artifacts/docs/prd.md`);
    expect(uploads[0]?.url).toContain('exp=900');

    await finish(runId).expect(200);
    const res = await complete(runId, {
      summary: 'Đã viết PRD',
      tests_added: 0,
      coverage: 80,
      open_questions: ['Dùng SSO của công ty?', { text: 'Cổng thanh toán nào?', blocking: true }],
      artifacts: [
        { path: 'docs/prd.md', type: 'doc' },
        { path: 'flow.mmd', type: 'diagram' },
      ],
    }).expect(200);

    const body = res.body as {
      taskStatus: string;
      prUrl: string;
      prCreated: boolean;
      artifacts: Array<{ path: string; version: number; checksum: string; type: string }>;
      questionIds: string[];
    };
    expect(body).toMatchObject({
      taskStatus: 'awaiting_review',
      prUrl: `https://github.com/${ORG}/app/pull/1`,
      prCreated: true,
    });
    expect(body.artifacts).toEqual([
      expect.objectContaining({
        path: 'docs/prd.md',
        type: 'doc',
        version: 1,
        checksum: createHash('sha256').update('# PRD').digest('hex'),
      }),
      expect.objectContaining({ path: 'flow.mmd', type: 'diagram', version: 1 }),
    ]);

    // PR đúng repo, đúng branch, mô tả có tóm tắt + câu hỏi + artifact.
    const call = pulls.calls.at(-1);
    expect(call).toMatchObject({ repo: 'app', head: `agent/${taskId}` });
    expect(call?.title).toMatch(/^\[\w+\] /);
    expect(call?.body).toContain('Đã viết PRD');
    expect(call?.body).toContain('Dùng SSO của công ty?');
    expect(call?.body).toContain('`docs/prd.md` (doc)');

    const run = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({
      summary: 'Đã viết PRD',
      prUrl: body.prUrl,
      tokensIn: 1200,
      tokensOut: 300,
      exitStatus: 'success',
    });
    expect(run.costUsd.toString()).toBe('0.0456');

    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(task.status).toBe('awaiting_review');

    // SKL-02: câu hỏi chuỗi → non-blocking; { text, blocking } → giữ cờ blocking.
    const qs = await db.question.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
    expect(qs).toHaveLength(2);
    expect(qs[0]).toMatchObject({ status: 'open', blocking: false });
    expect(qs[0]?.text).toContain('Dùng SSO của công ty?');
    expect(qs[1]).toMatchObject({ status: 'open', blocking: true });
    expect(qs[1]?.text).toContain('Cổng thanh toán nào?');
    expect(body.questionIds).toEqual(qs.map((q) => q.id));

    const arts = await db.artifact.findMany({ where: { runId }, orderBy: { pathOrUri: 'asc' } });
    expect(arts.map((a) => [a.pathOrUri, a.projectId, a.approved])).toEqual([
      ['docs/prd.md', projectId, false],
      ['flow.mmd', projectId, false],
    ]);

    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.complete', entityId: runId },
    });
    expect(audit.projectId).toBe(projectId);
    expect(audit.actor).toMatch(/^runner:/);
    expect(audit.payload).toMatchObject({ prUrl: body.prUrl, questions: 2, coverage: 80 });
    const up = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.artifact_upload', entityId: runId },
    });
    expect(up.projectId).toBe(projectId);
    expect(
      await db.auditLog.count({ where: { action: 'task.transition', entityId: taskId } }),
    ).toBeGreaterThanOrEqual(2);
  });

  it('cùng đường dẫn ở run sau → version tăng; PR của branch đã có → created = false', async () => {
    pulls.mode = 'ok';
    const { projectId, runId, tasks } = await openRun();
    await upload(runId, [{ path: 'report.md', type: 'report', body: 'v1' }]);
    await finish(runId).expect(200);
    await complete(runId, {
      summary: 'Lần 1',
      artifacts: [{ path: 'report.md', type: 'report' }],
    }).expect(200);

    // Task khác của cùng dự án, cùng đường dẫn artifact.
    const first = tasks[0];
    if (!first) throw new Error('Dự án không có task');
    const { id: other } = await db.task.create({
      data: {
        phaseId: first.phaseId,
        title: 'Task thứ hai',
        skill: first.skill,
        agentRole: first.agentRole,
        status: 'running',
        attempt: 1,
      },
    });
    const r2 = (await http().post(`/tasks/${other}/runs`).set(auth(runner)).send({}).expect(201))
      .body as { runId: string };
    await upload(r2.runId, [{ path: 'report.md', type: 'report', body: 'v2' }]);
    await finish(r2.runId).expect(200);
    const res = await complete(r2.runId, {
      summary: 'Lần 2',
      artifacts: [{ path: 'report.md', type: 'report' }],
    }).expect(200);
    expect((res.body as { artifacts: Array<{ version: number }> }).artifacts[0]?.version).toBe(2);
    const all = await db.artifact.findMany({
      where: { projectId, pathOrUri: 'report.md' },
      orderBy: { version: 'asc' },
    });
    expect(all.map((a) => a.version)).toEqual([1, 2]);

    // Rework cùng branch: GitHub giả trả PR cũ.
    const again = await pulls.ensure({
      repo: 'app',
      head: `agent/${other}`,
      title: 't',
      body: 'b',
    });
    expect(again.created).toBe(false);
  });

  it('branch không có commit (task chỉ ra artifact) → không có PR, vẫn hoàn tất', async () => {
    pulls.mode = 'no_commits';
    const { taskId, runId } = await openRun();
    await finish(runId).expect(200);
    const res = await complete(runId, { summary: 'Chỉ tài liệu' }).expect(200);
    expect(res.body).toMatchObject({
      prUrl: null,
      prCreated: false,
      taskStatus: 'awaiting_review',
    });
    expect((await db.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe(
      'awaiting_review',
    );
  });

  it('GitHub lỗi → 502 (lỗi khác → 500), task vẫn running, chưa ghi gì', async () => {
    pulls.mode = 'error';
    const { taskId, runId } = await openRun();
    await finish(runId).expect(200);
    await complete(runId, { summary: 'x', open_questions: ['Q'] }).expect(502);
    expect((await db.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('running');
    expect((await db.agentRun.findUniqueOrThrow({ where: { id: runId } })).summary).toBeNull();
    pulls.mode = 'crash';
    await complete(runId, { summary: 'x' }).expect(500);
    pulls.mode = 'ok';
    await complete(runId, { summary: 'x' }).expect(200);
  });

  it('artifact khai báo nhưng chưa upload → 422', async () => {
    pulls.mode = 'ok';
    const { taskId, runId } = await openRun();
    await finish(runId).expect(200);
    const res = await complete(runId, {
      summary: 'x',
      artifacts: [{ path: 'missing.md', type: 'doc' }],
    }).expect(422);
    expect(JSON.stringify(res.body)).toContain('missing.md');
    expect((await db.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('running');
  });

  it('thứ tự sai: complete trước finish / run failed / complete hai lần → 409', async () => {
    pulls.mode = 'ok';
    const a = await openRun();
    await complete(a.runId, { summary: 'x' }).expect(409);
    await finish(a.runId).expect(200);
    await complete(a.runId, { summary: 'x' }).expect(200);
    await complete(a.runId, { summary: 'x' }).expect(409);

    const b = await openRun();
    await finish(b.runId, 'failed').expect(200);
    await complete(b.runId, { summary: 'x' }).expect(409);

    // Task không còn running (PM block) → 409.
    const c = await openRun();
    await finish(c.runId).expect(200);
    await db.task.update({ where: { id: c.taskId }, data: { status: 'blocked' } });
    await complete(c.runId, { summary: 'x' }).expect(409);
  });

  it('upload: run đã đóng hoặc task không chạy → 409; dữ liệu sai → 400', async () => {
    const { taskId, runId } = await openRun();
    const send = (files: unknown) =>
      http().post(`/runs/${runId}/artifacts`).set(auth(runner)).send({ files });
    await send([{ path: '../x.md', type: 'doc', size: 1 }]).expect(400);
    await send([{ path: 'a.sh', type: 'doc', size: 1 }]).expect(400);
    await send([{ path: 'a.md', type: 'doc', size: 30 * 1024 * 1024 }]).expect(400);
    await send([]).expect(400);
    await db.task.update({ where: { id: taskId }, data: { status: 'blocked' } });
    await send([{ path: 'a.md', type: 'doc', size: 1 }]).expect(409);
    await db.task.update({ where: { id: taskId }, data: { status: 'running' } });
    await finish(runId).expect(200);
    await send([{ path: 'a.md', type: 'doc', size: 1 }]).expect(409);
  });

  it('result sai → 400; run không tồn tại → 404; id sai → 400', async () => {
    const { runId } = await openRun();
    await finish(runId).expect(200);
    await complete(runId, {}).expect(400);
    await complete(runId, { summary: 'x', artifacts: [{ path: '/etc/x.md', type: 'doc' }] }).expect(
      400,
    );
    await complete(randomUUID(), { summary: 'x' }).expect(404);
    await http().post('/runs/x/complete').set(auth(runner)).send({}).expect(400);
    await http()
      .post(`/runs/${randomUUID()}/artifacts`)
      .set(auth(runner))
      .send({ files: [{ path: 'a.md', type: 'doc', size: 1 }] })
      .expect(404);
  });

  it('chỉ runner được gọi: PM và reporter → 403', async () => {
    const { runId } = await openRun();
    await complete(runId, { summary: 'x' }, pm).expect(403);
    await complete(runId, { summary: 'x' }, reporter).expect(403);
    await http()
      .post(`/runs/${runId}/artifacts`)
      .set(auth(pm))
      .send({ files: [{ path: 'a.md', type: 'doc', size: 1 }] })
      .expect(403);
  });

  it('dự án chưa có repo → 409', async () => {
    const { runId } = await openRun(null);
    await finish(runId).expect(200);
    await complete(runId, { summary: 'x' }).expect(409);
  });

  it('chưa cấu hình kho file / GitHub App → 503', async () => {
    const { runId } = await openRun();
    const b = () => request(bare.getHttpServer());
    await b()
      .post(`/runs/${runId}/artifacts`)
      .set(auth(runner))
      .send({ files: [{ path: 'a.md', type: 'doc', size: 1 }] })
      .expect(503);
    await finish(runId).expect(200);
    await b()
      .post(`/runs/${runId}/complete`)
      .set(auth(runner))
      .send({ result: { summary: 'x', artifacts: [{ path: 'a.md', type: 'doc' }] } })
      .expect(503);
    await b()
      .post(`/runs/${runId}/complete`)
      .set(auth(runner))
      .send({ result: { summary: 'x' } })
      .expect(503);
  });
});
