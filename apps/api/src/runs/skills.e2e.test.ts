/**
 * E2E SKL-01: API ghim skill theo git SHA khi mở run, đồng bộ bảng skill_version, cấp token
 * chỉ đọc repo skills cho runner. DoD: đổi version skill không ảnh hưởng run đang chạy.
 */
import type { INestApplication } from '@nestjs/common';
import {
  GitHubAppError,
  type RepoPermissions,
  type RepoToken,
  type RepoTokenProvider,
  type SkillsSource,
} from '@agentic-pm/github-app';
import { repoAccessSchema, runContextSchema } from '@agentic-pm/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config/config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { resetDatabase } from '../db/reset.js';
import { pmBearer, serviceBearer } from '../test/helpers.js';

const url = process.env['DATABASE_URL'];
const JWT = 'skills-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  GITHUB_ORG: 'mannguyen-org',
  SKILLS_REPO: 'agentic-pm-skills',
};
const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const SHA3 = '3'.repeat(40);

class FakeTokens implements RepoTokenProvider {
  readonly calls: Array<{ repo: string; permissions: RepoPermissions }> = [];
  getRepoToken(repo: string, permissions: RepoPermissions): Promise<RepoToken> {
    this.calls.push({ repo, permissions });
    return Promise.resolve({
      token: `ghs_${repo}`,
      expiresAt: new Date('2026-12-27T09:00:00Z'),
      repo,
      permissions: { ...permissions, metadata: 'read' },
    });
  }
}

/** Repo skills giả: trạng thái main thay đổi được giữa các lần mở run. */
class FakeSkills implements SkillsSource {
  state: { sha: string; version: string } | 'missing' | 'broken' | 'down' = {
    sha: SHA1,
    version: '1.0.0',
  };
  resolve(name: string) {
    const s = this.state;
    if (s === 'missing') return Promise.resolve(null);
    if (s === 'down') return Promise.reject(new GitHubAppError('GitHub GET → 503', 503));
    if (s === 'broken') return Promise.resolve({ sha: SHA3, skillMd: '# không frontmatter' });
    return Promise.resolve({
      sha: s.sha,
      skillMd: `---\nname: ${name}\ndescription: Skill ${name}\nversion: ${s.version}\n---\n# ${name}\n`,
    });
  }
}

describe.skipIf(!url)('SKL-01 · ghim skill theo SHA khi mở run', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const tokens = new FakeTokens();
  const skills = new FakeSkills();
  let pm = '';
  let runner = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  const startedTask = async () => {
    const p = (
      await http()
        .post('/projects')
        .set(auth(pm))
        .send({ code: `SK-${++seq}`, name: `Skills ${seq}` })
        .expect(201)
    ).body as { id: string };
    await db.project.update({
      where: { id: p.id },
      data: { repoUrl: 'https://github.com/mannguyen-org/app' },
    });
    const [t] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    const taskId = t?.id ?? '';
    await http()
      .post(`/tasks/${taskId}/transitions`)
      .set(auth(runner))
      .send({ event: 'start' })
      .expect(200);
    return { taskId, skill: t?.skill ?? '' };
  };
  const open = async (taskId: string) =>
    runContextSchema.parse(
      (await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(201)).body,
    );

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    app = await createApp(loadConfig(CONFIG), { repoTokens: tokens, skillsSource: skills });
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('mở run → ngữ cảnh có skill ghim SHA, ghi skill_version, gắn vào agent_run, audit', async () => {
    skills.state = { sha: SHA1, version: '1.0.0' };
    const { taskId, skill } = await startedTask();
    const ctx = await open(taskId);
    expect(ctx.skill).toEqual({ name: skill, version: '1.0.0', sha: SHA1 });
    expect(ctx.notes).toEqual([]);
    const run = await db.agentRun.findUniqueOrThrow({
      where: { id: ctx.runId },
      include: { skillVersion: true },
    });
    expect(run.skillVersion).toMatchObject({ skillName: skill, version: '1.0.0', gitSha: SHA1 });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'run.open', entityId: ctx.runId },
    });
    expect(audit.payload).toMatchObject({ skill: { name: skill, version: '1.0.0', sha: SHA1 } });
  });

  it('DoD: main đổi version giữa chừng → run đang chạy giữ SHA cũ, run mới nhận SHA mới', async () => {
    skills.state = { sha: SHA1, version: '1.0.0' };
    const a = await startedTask();
    const runA = await open(a.taskId);
    skills.state = { sha: SHA2, version: '1.1.0' };
    const b = await startedTask();
    const runB = await open(b.taskId);

    expect(runA.skill).toMatchObject({ version: '1.0.0', sha: SHA1 });
    expect(runB.skill).toMatchObject({ version: '1.1.0', sha: SHA2 });
    const ra = await db.agentRun.findUniqueOrThrow({
      where: { id: runA.runId },
      include: { skillVersion: true },
    });
    expect(ra.skillVersion).toMatchObject({ version: '1.0.0', gitSha: SHA1 });
    expect(
      await db.skillVersion.count({
        where: { skillName: a.skill, version: { in: ['1.0.0', '1.1.0'] } },
      }),
    ).toBe(2);
  });

  it('nội dung đổi mà không tăng version → vẫn ghim SHA mới, cảnh báo vào notes, cập nhật skill_version', async () => {
    skills.state = { sha: SHA1, version: '2.0.0' };
    const a = await startedTask();
    await open(a.taskId);
    skills.state = { sha: SHA2, version: '2.0.0' };
    const b = await startedTask();
    const ctx = await open(b.taskId);
    expect(ctx.skill).toMatchObject({ version: '2.0.0', sha: SHA2 });
    expect(ctx.notes.join('\n')).toMatch(/2\.0\.0.*không tăng version/);
    const row = await db.skillVersion.findUniqueOrThrow({
      where: { skillName_version: { skillName: b.skill, version: '2.0.0' } },
    });
    expect(row.gitSha).toBe(SHA2);
  });

  it('repo skills chưa có skill / SKILL.md sai → skill null, run vẫn mở, ghi chú lý do', async () => {
    skills.state = 'missing';
    const a = await startedTask();
    const ca = await open(a.taskId);
    expect(ca.skill).toBeNull();
    expect(ca.notes.join('\n')).toMatch(/chưa có skill/);
    const ra = await db.agentRun.findUniqueOrThrow({ where: { id: ca.runId } });
    expect(ra.skillVersionId).toBeNull();

    skills.state = 'broken';
    const b = await startedTask();
    const cb = await open(b.taskId);
    expect(cb.skill).toBeNull();
    expect(cb.notes.join('\n')).toMatch(/frontmatter/);
  });

  it('GitHub lỗi khi ghim skill → 502, không tạo agent_run (runner fail rồi retry)', async () => {
    skills.state = 'down';
    const { taskId } = await startedTask();
    await http().post(`/tasks/${taskId}/runs`).set(auth(runner)).send({}).expect(502);
    expect(await db.agentRun.count({ where: { taskId } })).toBe(0);
    skills.state = { sha: SHA1, version: '1.0.0' };
  });

  it('repo-access: kèm token chỉ đọc repo skills (contents:read), audit ghi repo skills', async () => {
    const { taskId } = await startedTask();
    tokens.calls.length = 0;
    const res = await http()
      .post(`/tasks/${taskId}/repo-access`)
      .set(auth(runner))
      .send({})
      .expect(200);
    const body = repoAccessSchema.parse(res.body);
    expect(body.skills).toEqual({
      cloneUrl: 'https://github.com/mannguyen-org/agentic-pm-skills.git',
      token: 'ghs_agentic-pm-skills',
      expiresAt: '2026-12-27T09:00:00.000Z',
    });
    expect(tokens.calls).toEqual([
      { repo: 'app', permissions: { contents: 'write', pull_requests: 'write' } },
      { repo: 'agentic-pm-skills', permissions: { contents: 'read' } },
    ]);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'repo.access', entityId: taskId },
    });
    expect(audit.payload).toMatchObject({ skillsRepo: 'mannguyen-org/agentic-pm-skills' });
    expect(JSON.stringify(audit.payload)).not.toContain('ghs_');
  });
});

describe.skipIf(!url)('SKL-01 · không cấu hình SKILLS_REPO', () => {
  let app: INestApplication;
  let db: PrismaClient;
  const tokens = new FakeTokens();

  beforeAll(async () => {
    db = createPrismaClient(url ?? '');
    const rest: Record<string, string | undefined> = { ...CONFIG };
    delete rest['SKILLS_REPO'];
    app = await createApp(loadConfig(rest), { repoTokens: tokens });
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('mở run → skill null, không ghi chú; repo-access → skills null (hành vi cũ)', async () => {
    const pm = await pmBearer(db, JWT);
    const runner = await serviceBearer(db, 'runner');
    const http = () => request(app.getHttpServer());
    const p = (
      await http()
        .post('/projects')
        .set({ Authorization: `Bearer ${pm}` })
        .send({ code: 'SK-NONE', name: 'Không skills' })
        .expect(201)
    ).body as { id: string };
    await db.project.update({
      where: { id: p.id },
      data: { repoUrl: 'https://github.com/mannguyen-org/app' },
    });
    const [t] = await db.task.findMany({ where: { phase: { projectId: p.id } } });
    const r = { Authorization: `Bearer ${runner}` };
    await http().post(`/tasks/${t?.id}/transitions`).set(r).send({ event: 'start' }).expect(200);
    const ctx = runContextSchema.parse(
      (await http().post(`/tasks/${t?.id}/runs`).set(r).send({}).expect(201)).body,
    );
    expect(ctx).toMatchObject({ skill: null, notes: [] });
    const acc = repoAccessSchema.parse(
      (await http().post(`/tasks/${t?.id}/repo-access`).set(r).send({}).expect(200)).body,
    );
    expect(acc.skills).toBeNull();
  });
});
