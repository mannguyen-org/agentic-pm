/**
 * E2E API-07 (Audit log) trên Postgres thật.
 * DoD: mọi quyết định của PM có dấu vết (actor, IP từ CF-Connecting-IP, requestId, dự án).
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
const JWT = 'audit-e2e-secret-'.repeat(3);
const CONFIG = {
  DATABASE_URL: url,
  LOG_LEVEL: 'silent',
  JWT_SECRET: JWT,
  AUTH_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};
const PM_IP = '203.0.113.7';
const NO_SUCH = '00000000-0000-7000-8000-000000000000';

interface TaskBody {
  id: string;
  phase: string;
  status: string;
}
interface ProjectBody {
  id: string;
  phases: Array<{ code: string; gate: { id: string; code: string } | null }>;
}
interface AuditItem {
  id: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string | null;
  projectId: string | null;
  ip: string | null;
  requestId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}
interface AuditPage {
  items: AuditItem[];
  nextCursor: string | null;
}

describe.skipIf(!url)('API-07 · audit log', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let pm = '';
  let runner = '';
  let scheduler = '';
  let reporter = '';
  let seq = 0;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  /** Gọi API như từ sau Cloudflare: có CF-Connecting-IP và X-Request-Id riêng cho từng lần. */
  const calls: Array<{ requestId: string; who: 'pm' | 'service'; label: string }> = [];
  const act = async (
    token: string,
    method: 'post' | 'patch',
    path: string,
    body: Record<string, unknown> = {},
    status = method === 'post' &&
    !/\/(transitions|approve|request-changes|reject|reopen|send|answer|metrics)$/.test(path)
      ? 201
      : 200,
  ) => {
    const requestId = `api07-${++seq}`;
    calls.push({ requestId, who: token === pm ? 'pm' : 'service', label: `${method} ${path}` });
    const res = await http()
      [method](path)
      .set(auth(token))
      .set('CF-Connecting-IP', PM_IP)
      .set('X-Request-Id', requestId)
      .send(body);
    expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(status);
    return res.body as Record<string, unknown>;
  };

  const project = async (id: string) =>
    (await http().get(`/projects/${id}`).set(auth(pm)).expect(200)).body as ProjectBody;
  const tasksOf = async (projectId: string) =>
    (await http().get(`/projects/${projectId}/tasks`).set(auth(pm)).expect(200)).body as TaskBody[];
  const audit = async (projectId: string, query: Record<string, string> = {}, token = pm) =>
    (await http().get(`/projects/${projectId}/audit`).query(query).set(auth(token)).expect(200))
      .body as AuditPage;

  let projectId = '';

  beforeAll(async () => {
    await resetDatabase(url ?? '');
    db = createPrismaClient(url ?? '');
    pm = await pmBearer(db, JWT);
    runner = await serviceBearer(db, 'runner');
    scheduler = await serviceBearer(db, 'scheduler');
    reporter = await serviceBearer(db, 'reporter');
    app = await createApp(loadConfig(CONFIG));
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('DoD: mọi quyết định của PM trong vòng đời một dự án đều có dòng audit đầy đủ', async () => {
    // Dự án + câu hỏi cho khách
    const p = await act(pm, 'post', '/projects', { code: 'AUD-1', name: 'Dự án audit' });
    projectId = String(p['id']);
    await act(pm, 'patch', `/projects/${projectId}`, { name: 'Dự án audit (đổi tên)' });
    const q = await act(pm, 'post', `/projects/${projectId}/questions`, { text: 'Dùng SSO?' });
    const qid = String(q['id']);
    await act(pm, 'patch', `/projects/${projectId}/questions/${qid}`, { blocking: true });
    await act(pm, 'post', `/projects/${projectId}/questions/${qid}/send`);
    await act(pm, 'post', `/projects/${projectId}/questions/${qid}/answer`, { answer: 'Có' });

    // Task: PM tạo, sửa, đưa vào hàng đợi; runner chạy; PM duyệt / yêu cầu sửa / từ chối
    const [p0] = await tasksOf(projectId);
    const orig = p0?.id ?? '';
    const extra = await act(pm, 'post', `/projects/${projectId}/tasks`, {
      phase: 'P0',
      title: 'Phỏng vấn thêm khách',
      agentRole: 'analyst',
      skill: 'req-clarify',
    });
    const extraId = String(extra['id']);
    await act(pm, 'patch', `/tasks/${extraId}`, { title: 'Phỏng vấn thêm khách (sửa)' });
    await act(pm, 'post', `/tasks/${extraId}/transitions`, { event: 'queue' });

    await act(runner, 'post', `/tasks/${orig}/transitions`, { event: 'start' });
    await act(runner, 'post', `/tasks/${orig}/transitions`, { event: 'complete' });
    await act(pm, 'post', `/tasks/${orig}/request-changes`, { feedback: 'Thiếu NFR' });
    await act(scheduler, 'post', `/tasks/${orig}/transitions`, { event: 'requeue' });
    await act(runner, 'post', `/tasks/${orig}/transitions`, { event: 'start' });
    await act(runner, 'post', `/tasks/${orig}/transitions`, { event: 'complete' });
    await act(pm, 'post', `/tasks/${orig}/approve`, {});

    await act(runner, 'post', `/tasks/${extraId}/transitions`, { event: 'start' });
    await act(runner, 'post', `/tasks/${extraId}/transitions`, { event: 'complete' });
    await act(pm, 'post', `/tasks/${extraId}/reject`, { feedback: 'Không cần nữa' });

    // Gate G1: checklist, số liệu, No-Go, mở lại, Go
    const g1 = (await project(projectId)).phases.find((x) => x.gate?.code === 'G1')?.gate?.id;
    for (const key of ['scope_clear', 'nfr_defined', 'acceptance_criteria']) {
      await act(pm, 'patch', `/gates/${g1}/checklist`, { key, checked: true });
    }
    await act(pm, 'post', `/gates/${g1}/metrics`, { ciPassed: true });
    await act(pm, 'post', `/gates/${g1}/reject`, { feedback: 'Chờ khách xác nhận' });
    await act(pm, 'post', `/gates/${g1}/reopen`);
    await act(pm, 'post', `/gates/${g1}/approve`, {});

    // Mỗi lần gọi ghi ít nhất một dòng audit, gắn đúng request, IP thật, dự án, người làm
    for (const c of calls) {
      const rows = await db.auditLog.findMany({ where: { requestId: c.requestId } });
      expect(rows.length, `không có audit cho ${c.label}`).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.ip, c.label).toBe(PM_IP);
        expect(r.projectId, c.label).toBe(projectId);
        expect(r.actor, c.label).toMatch(c.who === 'pm' ? /^pm:/ : /^(runner|scheduler):/);
      }
    }
    const pmDecisions = (await audit(projectId, { limit: '100' })).items
      .filter((i) => i.actor.startsWith('pm:'))
      .map((i) => i.action);
    for (const a of [
      'project.create',
      'project.update',
      'question.create',
      'question.answer',
      'task.create',
      'task.update',
      'task.review',
      'gate.checklist',
      'gate.metrics',
      'gate.reject',
      'gate.reopen',
      'gate.approve',
    ]) {
      expect(pmDecisions, a).toContain(a);
    }
  });

  it('GET /projects/:id/audit: mới nhất trước, lọc theo action/actor/entity/thời gian, phân trang', async () => {
    const all = await audit(projectId, { limit: '100' });
    expect(all.nextCursor).toBeNull();
    const ids = all.items.map((i) => i.id);
    expect([...ids].sort().reverse()).toEqual(ids);
    expect(all.items.every((i) => i.projectId === projectId)).toBe(true);

    const gates = await audit(projectId, { action: 'gate.' });
    expect(gates.items.length).toBeGreaterThan(0);
    expect(gates.items.every((i) => i.action.startsWith('gate.'))).toBe(true);

    const approve = await audit(projectId, { action: 'gate.approve' });
    expect(approve.items).toHaveLength(1);
    expect(approve.items[0]).toMatchObject({ entity: 'gate', ip: PM_IP });

    const runnerRows = await audit(projectId, {
      actor: all.items.find((i) => i.actor.startsWith('runner:'))?.actor ?? '',
    });
    expect(runnerRows.items.length).toBeGreaterThan(0);
    expect(runnerRows.items.every((i) => i.actor.startsWith('runner:'))).toBe(true);

    const onTasks = await audit(projectId, { entity: 'task' });
    expect(onTasks.items.every((i) => i.entity === 'task')).toBe(true);

    const future = new Date(Date.now() + 60_000).toISOString();
    expect((await audit(projectId, { from: future })).items).toEqual([]);
    expect((await audit(projectId, { to: future, limit: '100' })).items).toHaveLength(ids.length);

    // Phân trang bằng cursor: đi hết các trang phải ra đúng danh sách đầy đủ
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: AuditPage = await audit(projectId, { limit: '5', ...(cursor ? { cursor } : {}) });
      expect(page.items.length).toBeLessThanOrEqual(5);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(ids);
  });

  it('chỉ thấy audit của dự án đó; reporter đọc được, runner thì không; dự án lạ → 404; query sai → 400', async () => {
    const other = await act(pm, 'post', '/projects', { code: 'AUD-2', name: 'Dự án khác' });
    const mine = await audit(projectId, { limit: '100' });
    expect(mine.items.some((i) => i.entityId === other['id'])).toBe(false);

    const asReporter = await audit(projectId, { limit: '1' }, reporter);
    expect(asReporter.items).toHaveLength(1);
    expect(asReporter.nextCursor).not.toBeNull();

    await http().get(`/projects/${projectId}/audit`).set(auth(runner)).expect(403);
    await http().get(`/projects/${NO_SUCH}/audit`).set(auth(pm)).expect(404);
    await http().get('/projects/khong-phai-uuid/audit').set(auth(pm)).expect(400);
    for (const bad of [
      { limit: '0' },
      { limit: '101' },
      { from: 'hôm qua' },
      { cursor: 'x' },
      { foo: '1' },
    ]) {
      await http().get(`/projects/${projectId}/audit`).query(bad).set(auth(pm)).expect(400);
    }
  });

  it('bị từ chối quyền (403) cũng để lại dấu vết, kèm IP', async () => {
    await http()
      .post('/projects')
      .set(auth(reporter))
      .set('CF-Connecting-IP', '198.51.100.9')
      .send({ code: 'AUD-X', name: 'x' })
      .expect(403);
    const row = await db.auditLog.findFirstOrThrow({
      where: { action: 'auth.forbidden', ip: '198.51.100.9' },
    });
    expect(row.actor).toMatch(/^reporter:/);
    expect(row.payload).toMatchObject({ method: 'POST', path: '/projects' });
  });

  it('bảng chỉ ghi thêm: UPDATE / DELETE bị DB chặn', async () => {
    const row = await db.auditLog.findFirstOrThrow({ where: { projectId } });
    await expect(
      db.$executeRaw`UPDATE audit_log SET actor = 'hacker' WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(db.$executeRaw`DELETE FROM audit_log WHERE id = ${row.id}::uuid`).rejects.toThrow(
      /append-only/,
    );
    expect((await db.auditLog.findUniqueOrThrow({ where: { id: row.id } })).actor).toBe(row.actor);
  });

  it('dòng audit ghi trực tiếp vẫn được DB tự gắn dự án theo entity', async () => {
    const [t] = await tasksOf(projectId);
    const row = await db.auditLog.create({
      data: { actor: 'cli:test', action: 'task.note', entity: 'task', entityId: t?.id ?? '' },
    });
    expect(row.projectId).toBe(projectId);
  });
});
