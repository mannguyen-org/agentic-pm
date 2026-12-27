import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient } from './api-client.js';

const TASK = '01900000-0000-7000-8000-00000000000a';

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fn = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fn, calls };
}

describe('api-client', () => {
  it('transition: POST /tasks/:id/transitions kèm Bearer token, trả status', async () => {
    const f = fakeFetch(200, { id: TASK });
    const api = createApiClient({ apiUrl: 'http://api/', token: 'tok', fetch: f.fn });
    await expect(api.transition(TASK, { event: 'start' })).resolves.toEqual({
      ok: true,
      status: 200,
    });
    expect(f.calls[0]?.url).toBe(`http://api/tasks/${TASK}/transitions`);
    expect(f.calls[0]?.init?.method).toBe('POST');
    expect(new Headers(f.calls[0]?.init?.headers).get('authorization')).toBe('Bearer tok');
    expect(f.calls[0]?.init?.body).toBe(JSON.stringify({ event: 'start' }));

    const conflict = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(409, {}).fn,
    });
    await expect(conflict.transition(TASK, { event: 'start' })).resolves.toEqual({
      ok: false,
      status: 409,
    });
  });

  it('repoAccess: kiểm dữ liệu trả về; lỗi HTTP → ApiError không lộ token', async () => {
    const access = {
      cloneUrl: 'https://github.com/o/r.git',
      token: 'ghs_x',
      expiresAt: '2026-12-27T09:00:00.000Z',
      branch: `agent/${TASK}`,
    };
    const ok = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(200, access).fn,
    });
    await expect(ok.repoAccess(TASK)).resolves.toEqual({ ...access, skills: null });

    const bad = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(409, { error: { message: 'Dự án chưa có repo' } }).fn,
    });
    const err = await bad.repoAccess(TASK).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect(String(err)).toContain('Dự án chưa có repo');
    expect(String(err)).not.toContain('tok');

    const garbage = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(200, { token: '' }).fn,
    });
    await expect(garbage.repoAccess(TASK)).rejects.toThrow();
  });

  it('lỗi không có JSON → thông điệp lấy statusText', async () => {
    const api = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: () =>
        Promise.resolve(new Response('bad gateway', { status: 502, statusText: 'Bad Gateway' })),
    });
    await expect(api.repoAccess(TASK)).rejects.toThrow('repo-access 502: Bad Gateway');
  });

  it('mặc định dùng fetch toàn cục', async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = () => Promise.resolve(new Response(null, { status: 204 }));
    try {
      const api = createApiClient({ apiUrl: 'http://api', token: 'tok' });
      await expect(api.transition(TASK, { event: 'start' })).resolves.toEqual({
        ok: true,
        status: 204,
      });
    } finally {
      globalThis.fetch = orig;
    }
  });

  it('RUN-03: openRun kiểm ngữ cảnh, postEvents trả cancelRequested, finishRun', async () => {
    const ctx = {
      runId: '01900000-0000-7000-8000-0000000000aa',
      profile: {
        role: 'analyst',
        name: 'A',
        model: 'm',
        systemPrompt: '',
        allowedTools: [],
        maxTurns: 5,
      },
      task: {
        id: TASK,
        title: 't',
        description: '',
        skill: 's',
        phase: 'P0',
        projectName: 'p',
        inputRefs: [],
        dueDate: null,
      },
      rework: false,
      attempt: 1,
      feedback: '',
    };
    const open = fakeFetch(201, ctx);
    await expect(
      createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: open.fn }).openRun(TASK),
    ).resolves.toEqual({
      ...ctx,
      skill: null,
      notes: [],
      inputs: { requirementFiles: [], questions: [] },
      gates: [],
    });
    expect(open.calls[0]?.url).toBe(`http://api/tasks/${TASK}/runs`);

    const bad = fakeFetch(409, { error: { message: 'Task chưa chạy' } });
    await expect(
      createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: bad.fn }).openRun(TASK),
    ).rejects.toThrow(/runs 409: Task chưa chạy/);

    const ev = fakeFetch(200, { accepted: 1, cancelRequested: true });
    const api = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: ev.fn });
    const events = [{ seq: 0, at: '2026-12-15T10:00:00.000Z', kind: 'text' as const, text: 'x' }];
    await expect(api.postEvents(ctx.runId, events)).resolves.toEqual({ cancelRequested: true });
    expect(ev.calls[0]?.url).toBe(`http://api/runs/${ctx.runId}/events`);
    expect(JSON.parse(String(ev.calls[0]?.init?.body))).toEqual({ events });

    const fin = fakeFetch(200, {});
    const api2 = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: fin.fn });
    await api2.finishRun(ctx.runId, {
      exitStatus: 'success',
      tokensIn: 1,
      tokensOut: 2,
      costUsd: null,
    });
    expect(fin.calls[0]?.url).toBe(`http://api/runs/${ctx.runId}/finish`);

    const err = fakeFetch(500, {});
    const api3 = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: err.fn });
    await expect(api3.postEvents(ctx.runId, events)).rejects.toThrow(/events 500/);
    await expect(
      api3.finishRun(ctx.runId, { exitStatus: 'failed', tokensIn: 0, tokensOut: 0, costUsd: null }),
    ).rejects.toThrow(/finish 500/);
  });

  it('RUN-04: requestUploads, putArtifact (không gửi token runner), completeRun', async () => {
    const RUN = '01900000-0000-7000-8000-0000000000aa';
    const upload = {
      path: 'a.md',
      url: 'https://s3.test/b/a.md?sig=1',
      contentType: 'text/markdown',
    };
    const req = fakeFetch(200, { uploads: [upload] });
    const api = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: req.fn });
    const files = [{ path: 'a.md', type: 'doc' as const, size: 3 }];
    await expect(api.requestUploads(RUN, files)).resolves.toEqual([upload]);
    expect(req.calls[0]?.url).toBe(`http://api/runs/${RUN}/artifacts`);
    expect(JSON.parse(String(req.calls[0]?.init?.body))).toEqual({ files });

    const put = fakeFetch(200, {});
    const api2 = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: put.fn });
    await api2.putArtifact(upload, Buffer.from('# A'));
    expect(put.calls[0]?.url).toBe(upload.url);
    expect(put.calls[0]?.init?.method).toBe('PUT');
    const h = new Headers(put.calls[0]?.init?.headers);
    expect(h.get('content-type')).toBe('text/markdown');
    expect(h.get('authorization')).toBeNull();
    expect(Buffer.from(put.calls[0]?.init?.body as Uint8Array).toString()).toBe('# A');

    const denied = createApiClient({
      apiUrl: 'http://api',
      token: 'tok',
      fetch: fakeFetch(403, {}).fn,
    });
    await expect(denied.putArtifact(upload, Buffer.from('x'))).rejects.toThrow(/upload a\.md 403/);

    const done = fakeFetch(200, {
      runId: RUN,
      taskStatus: 'awaiting_review',
      prUrl: null,
      artifacts: [],
    });
    const api3 = createApiClient({ apiUrl: 'http://api', token: 'tok', fetch: done.fn });
    const result = { summary: 's', open_questions: [], artifacts: [] };
    await expect(api3.completeRun(RUN, result)).resolves.toEqual({
      taskStatus: 'awaiting_review',
      prUrl: null,
    });
    expect(done.calls[0]?.url).toBe(`http://api/runs/${RUN}/complete`);
    expect(JSON.parse(String(done.calls[0]?.init?.body))).toEqual({ result });

    // SKL-03: kèm kết quả kiểm story khi có.
    const storyCheck = { total: 1, withAc: 1, problems: [], warnings: [] };
    await api3.completeRun(RUN, result, { storyCheck });
    expect(JSON.parse(String(done.calls[1]?.init?.body))).toEqual({ result, storyCheck });
  });
});
