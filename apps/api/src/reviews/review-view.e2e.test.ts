/**
 * E2E UI-05: dữ liệu cho màn hình duyệt (Postgres thật, kho file và GitHub giả).
 *  - GET /tasks/:id/review   gom task, dự án, run mới nhất, artifact, gate của phase, lịch sử review
 *  - GET /artifacts/:id/content  nội dung văn bản của artifact (đọc từ kho, tối đa 1 MB)
 *  - GET /tasks/:id/diff     file + patch của PR mà run mới nhất mở
 */
import type { INestApplication } from '@nestjs/common';
import type { PullRequests } from '@agentic-pm/github-app';
import { GitHubAppError } from '@agentic-pm/github-app';
import { artifactObjectKey } from '@agentic-pm/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { seed } from '../db/seed.js';
import { FakeStorage, pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'review-view-e2e-secret-'.repeat(3);
const ORG = 'acme-org';
const BASE = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'),
};

class FakePulls implements PullRequests {
  fail = false;
  /** Lỗi không phải của GitHub (vd. mạng) → để Nest trả 500. */
  crash = false;
  readonly asked: Array<{ repo: string; number: number }> = [];
  ensure(): Promise<never> {
    return Promise.reject(new Error('không dùng'));
  }
  files(o: { repo: string; number: number }) {
    this.asked.push(o);
    if (this.fail) return Promise.reject(new GitHubAppError('GitHub GET → 500: boom', 500));
    if (this.crash) return Promise.reject(new Error('socket hang up'));
    return Promise.resolve({
      files: [
        {
          path: 'docs/01-kickoff/prd.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          patch: '@@ -1 +1 @@\n-# PRD cũ\n+# PRD',
        },
      ],
      truncated: false,
    });
  }
}

interface ReviewView {
  task: { id: string; title: string; status: string; phase: string; agentRole: string };
  project: { id: string; code: string; name: string; status: string };
  run: {
    id: string;
    model: string;
    summary: string | null;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    prUrl: string | null;
    startedAt: string;
    endedAt: string | null;
  } | null;
  artifacts: Array<{ id: string; path: string; type: string; version: number; approved: boolean }>;
  gate: { code: string; checklist: Array<{ key: string; checked: boolean }> } | null;
  reviews: Array<{ decision: string }>;
}

describe.skipIf(!url)('UI-05 · dữ liệu màn hình duyệt', () => {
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

  /** Dự án có repo, task P0 chờ duyệt, run đã xong với 2 artifact (prd có 2 version). */
  const awaiting = async (o: { prUrl?: string | null; repoUrl?: string | null } = {}) => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `RV-${++seq}`, name: `Duyệt ${seq}`, bootstrapRepo: false })
        .expect(201)
    ).body as { id: string };
    await db.project.update({
      where: { id: p.id },
      data: { repoUrl: o.repoUrl === undefined ? `https://github.com/${ORG}/app` : o.repoUrl },
    });
    const task = await db.task.findFirstOrThrow({
      where: { phase: { projectId: p.id, code: 'P0' } },
    });
    await db.task.update({ where: { id: task.id }, data: { status: 'awaiting_review' } });
    const profile = await db.agentProfile.findUniqueOrThrow({ where: { role: 'analyst' } });
    const old = await db.agentRun.create({
      data: {
        taskId: task.id,
        agentProfileId: profile.id,
        model: 'old',
        startedAt: new Date(Date.UTC(2027, 0, 1)),
      },
    });
    const run = await db.agentRun.create({
      data: {
        taskId: task.id,
        agentProfileId: profile.id,
        model: 'claude-test',
        summary: 'Đã viết PRD và sơ đồ.',
        tokensIn: 182_000,
        tokensOut: 46_000,
        costUsd: '3.1',
        prUrl: o.prUrl === undefined ? `https://github.com/${ORG}/app/pull/7` : o.prUrl,
        startedAt: new Date(Date.UTC(2027, 0, 2, 8)),
        endedAt: new Date(Date.UTC(2027, 0, 2, 8, 31)),
        exitStatus: 'success',
      },
    });
    const art = (runId: string, path: string, version: number, type: 'doc' | 'diagram') =>
      db.artifact.create({
        data: { runId, projectId: p.id, type, pathOrUri: path, version, checksum: 'x' },
      });
    await art(old.id, 'docs/01-kickoff/prd.md', 1, 'doc');
    const prd = await art(run.id, 'docs/01-kickoff/prd.md', 2, 'doc');
    const erd = await art(run.id, 'docs/01-kickoff/flow.mmd', 1, 'diagram');
    storage.objects.set(artifactObjectKey(p.id, run.id, 'docs/01-kickoff/prd.md'), {
      body: Buffer.from('# PRD\n\nMục tiêu: đặt lịch.\n'),
      contentType: 'text/markdown',
    });
    return { projectId: p.id, taskId: task.id, runId: run.id, prd, erd };
  };

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    await seed(db);
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig({ ...BASE, GITHUB_ORG: ORG }), {
      storage,
      pullRequests: pulls,
    });
    await app.init();
    bare = await createApp(loadConfig(BASE));
    await bare.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await bare?.close();
    await db?.$disconnect();
  });

  describe('GET /tasks/:id/review', () => {
    it('gom đủ dữ liệu: run mới nhất, artifact bản mới nhất của task, gate phase, lịch sử', async () => {
      const { taskId, runId, prd, erd } = await awaiting();
      const res = await http().get(`/tasks/${taskId}/review`).set(auth(pm)).expect(200);
      const body = res.body as ReviewView;
      expect(body.task).toMatchObject({ id: taskId, status: 'awaiting_review', phase: 'P0' });
      expect(body.project.code).toMatch(/^RV-/);
      expect(body.run).toMatchObject({
        id: runId,
        model: 'claude-test',
        summary: 'Đã viết PRD và sơ đồ.',
        tokensIn: 182_000,
        tokensOut: 46_000,
        costUsd: 3.1,
        prUrl: `https://github.com/${ORG}/app/pull/7`,
      });
      expect(body.artifacts).toEqual([
        {
          id: erd.id,
          path: 'docs/01-kickoff/flow.mmd',
          type: 'diagram',
          version: 1,
          approved: false,
        },
        { id: prd.id, path: 'docs/01-kickoff/prd.md', type: 'doc', version: 2, approved: false },
      ]);
      expect(body.gate?.code).toBe('G1');
      expect(body.gate?.checklist.length).toBeGreaterThan(0);
      expect(body.reviews).toEqual([]);
    });

    it('task chưa có run: run null, artifact rỗng', async () => {
      const p = (
        await http()
          .post('/projects')
          .set(auth(pm))
          .send({ code: `RV-${++seq}`, name: 'Trống', bootstrapRepo: false })
          .expect(201)
      ).body as { id: string };
      const task = await db.task.findFirstOrThrow({ where: { phase: { projectId: p.id } } });
      const body = (await http().get(`/tasks/${task.id}/review`).set(auth(pm)).expect(200))
        .body as ReviewView;
      expect(body.run).toBeNull();
      expect(body.artifacts).toEqual([]);
    });

    it('404 task không có; 400 id sai; chỉ PM và reporter', async () => {
      const { taskId } = await awaiting();
      await http()
        .get('/tasks/00000000-0000-7000-8000-000000000000/review')
        .set(auth(pm))
        .expect(404);
      await http().get('/tasks/abc/review').set(auth(pm)).expect(400);
      await http().get(`/tasks/${taskId}/review`).set(auth(reporter)).expect(200);
      await http().get(`/tasks/${taskId}/review`).set(auth(runner)).expect(403);
      await http().get(`/tasks/${taskId}/review`).expect(401);
    });
  });

  describe('GET /artifacts/:id/content', () => {
    it('trả nội dung văn bản kèm thông tin artifact', async () => {
      const { prd } = await awaiting();
      const res = await http().get(`/artifacts/${prd.id}/content`).set(auth(pm)).expect(200);
      expect(res.body).toEqual({
        id: prd.id,
        path: 'docs/01-kickoff/prd.md',
        type: 'doc',
        version: 2,
        size: 35,
        content: '# PRD\n\nMục tiêu: đặt lịch.\n',
        unavailable: null,
      });
    });

    it('không có trong kho → unavailable=missing; quá 1 MB → too_large; nhị phân → binary', async () => {
      const { projectId, runId, erd } = await awaiting();
      const missing = await http().get(`/artifacts/${erd.id}/content`).set(auth(pm)).expect(200);
      expect(missing.body).toMatchObject({ content: null, unavailable: 'missing' });

      const key = artifactObjectKey(projectId, runId, 'docs/01-kickoff/flow.mmd');
      storage.objects.set(key, { body: Buffer.alloc(1_048_577, 97), contentType: 'text/plain' });
      const big = await http().get(`/artifacts/${erd.id}/content`).set(auth(pm)).expect(200);
      expect(big.body).toMatchObject({ content: null, unavailable: 'too_large', size: 1_048_577 });

      storage.objects.set(key, {
        body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]),
        contentType: 'image/png',
      });
      const bin = await http().get(`/artifacts/${erd.id}/content`).set(auth(pm)).expect(200);
      expect(bin.body).toMatchObject({ content: null, unavailable: 'binary' });
    });

    it('404 artifact không có; 503 khi chưa cấu hình kho; runner bị chặn', async () => {
      const { prd } = await awaiting();
      await http()
        .get('/artifacts/00000000-0000-7000-8000-000000000000/content')
        .set(auth(pm))
        .expect(404);
      await http().get(`/artifacts/${prd.id}/content`).set(auth(runner)).expect(403);
      await request(bare.getHttpServer())
        .get(`/artifacts/${prd.id}/content`)
        .set(auth(pm))
        .expect(503);
    });
  });

  describe('GET /tasks/:id/diff', () => {
    it('đọc file + patch của PR từ run mới nhất', async () => {
      pulls.fail = false;
      pulls.asked.length = 0;
      const { taskId } = await awaiting();
      const res = await http().get(`/tasks/${taskId}/diff`).set(auth(pm)).expect(200);
      expect(res.body).toEqual({
        prUrl: `https://github.com/${ORG}/app/pull/7`,
        files: [
          {
            path: 'docs/01-kickoff/prd.md',
            status: 'modified',
            additions: 1,
            deletions: 1,
            patch: '@@ -1 +1 @@\n-# PRD cũ\n+# PRD',
          },
        ],
        truncated: false,
      });
      expect(pulls.asked).toEqual([{ repo: 'app', number: 7 }]);
    });

    it('chưa có PR → prUrl null, không gọi GitHub', async () => {
      pulls.asked.length = 0;
      const { taskId } = await awaiting({ prUrl: null });
      const res = await http().get(`/tasks/${taskId}/diff`).set(auth(pm)).expect(200);
      expect(res.body).toEqual({ prUrl: null, files: [], truncated: false });
      expect(pulls.asked).toEqual([]);
    });

    it('PR của repo khác org/dự án → 409; GitHub lỗi → 502; lỗi khác → 500; chưa cấu hình GitHub → 503', async () => {
      const other = await awaiting({ prUrl: 'https://github.com/evil/app/pull/7' });
      await http().get(`/tasks/${other.taskId}/diff`).set(auth(pm)).expect(409);

      pulls.fail = true;
      const { taskId } = await awaiting();
      await http().get(`/tasks/${taskId}/diff`).set(auth(pm)).expect(502);
      pulls.fail = false;
      pulls.crash = true;
      await http().get(`/tasks/${taskId}/diff`).set(auth(pm)).expect(500);
      pulls.crash = false;

      await request(bare.getHttpServer()).get(`/tasks/${taskId}/diff`).set(auth(pm)).expect(503);
    });
  });
});
