import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  AgentJob,
  ArtifactUpload,
  RunContext,
  RunEvent,
  RunFinish,
  RunResult,
} from '@agentic-pm/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient, RunChecks } from './api-client.js';
import type { Executor } from './executor.js';
import { type RunDeps, runJob } from './run-job.js';
import { createRemote } from './test/git-fixture.js';

const TASK = '01900000-0000-7000-8000-00000000000a';
const RUN_ID = '01900000-0000-7000-8000-0000000000aa';
const JOB: AgentJob = {
  taskId: TASK,
  projectId: '01900000-0000-7000-8000-00000000000b',
  attempt: 1,
  agentRole: 'analyst',
  skill: 'req-clarify',
  model: 'sonnet',
  budget: { maxTokens: 1000, projectRemaining: null },
  timeoutMin: 45,
  rework: false,
  feedback: '',
};
const CTX: RunContext = {
  runId: RUN_ID,
  profile: {
    role: 'analyst',
    name: 'Analyst',
    model: 'sonnet',
    systemPrompt: '',
    allowedTools: [],
    maxTurns: 5,
  },
  task: {
    id: TASK,
    title: 't',
    description: '',
    skill: 'req-clarify',
    phase: 'P0',
    projectName: 'p',
    inputRefs: [],
    dueDate: null,
  },
  rework: false,
  attempt: 1,
  feedback: '',
  skill: null,
  notes: [],
  inputs: { requirementFiles: [], questions: [] },
  gates: [],
};

const RESULT = {
  summary: 'Đã phân tích',
  open_questions: ['Q?'],
  artifacts: [{ path: 'docs/a.md', type: 'doc' }],
};

/** Executor giả: agent tạo 1 commit, ghi result.json + 1 artifact (như agent thật) rồi báo thành công. */
const agent =
  (o: { result?: unknown; artifacts?: Record<string, string> } = {}): Executor =>
  (ctx) => {
    writeFileSync(join(ctx.dir, 'out.md'), 'x');
    // Agent lỡ `git add -A`: .agent/ vẫn không vào commit (đã exclude).
    mkdirSync(join(ctx.dir, '.agent', 'artifacts', 'docs'), { recursive: true });
    for (const [p, body] of Object.entries(o.artifacts ?? { 'docs/a.md': '# A' })) {
      writeFileSync(join(ctx.dir, '.agent', 'artifacts', p), body);
    }
    if (o.result !== null) {
      writeFileSync(join(ctx.dir, '.agent', 'result.json'), JSON.stringify(o.result ?? RESULT));
    }
    execFileSync('git', ['add', '-A'], { cwd: ctx.dir });
    execFileSync('git', ['commit', '-qm', 'docs: out'], { cwd: ctx.dir });
    ctx.sink.push('text', 'token ghs_t không được lộ');
    return Promise.resolve({
      status: 'success',
      usage: { tokensIn: 7, tokensOut: 3 },
      costUsd: 0.5,
    });
  };
const committing = agent();

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

function harness(
  opts: {
    startStatus?: number;
    accessFails?: boolean;
    openFails?: boolean;
    finishFails?: boolean;
    cancelFromApi?: boolean;
    eventsFailOnce?: boolean;
    completeFails?: boolean;
    putFails?: boolean;
    /** SKL-01: repo skills giả + ngữ cảnh ghim skill; noSkillsToken: API không cấp token skills. */
    skills?: { noSkillsToken?: boolean };
    /** SKL-02: ngữ cảnh có 1 file yêu cầu + 1 câu hỏi; corrupt: nội dung tải về sai sha256. */
    inputs?: { corrupt?: boolean };
  } = {},
) {
  const remote = createRemote();
  const skillsRemote = createRemote();
  cleanups.push(skillsRemote.cleanup);
  let ctx: RunContext = CTX;
  if (opts.skills) {
    const sha = skillsRemote.commit({ 'skills/req-clarify/SKILL.md': '# req-clarify v1' });
    skillsRemote.commit({ 'skills/req-clarify/SKILL.md': '# req-clarify v2' });
    ctx = {
      ...CTX,
      skill: { name: 'req-clarify', version: '1.0.0', sha },
      notes: ['Skill req-clarify 1.0.0: nội dung đổi nhưng không tăng version'],
    };
  }
  const downloads: string[] = [];
  if (opts.inputs) {
    const pdf = Buffer.from('%PDF yêu cầu');
    ctx = {
      ...ctx,
      inputs: {
        requirementFiles: [
          {
            id: '01900000-0000-7000-8000-0000000000f1',
            filename: 'Brief.pdf',
            path: 'brief.pdf',
            contentType: 'application/pdf',
            size: pdf.length,
            sha256: createHash('sha256').update(pdf).digest('hex'),
            url: 'https://s3.test/req/brief.pdf?sig=x',
          },
        ],
        questions: [
          {
            id: '01900000-0000-7000-8000-0000000000f2',
            text: 'SSO?',
            blocking: true,
            status: 'sent',
            answer: null,
          },
        ],
      },
    };
  }
  const corrupt = opts.inputs?.corrupt ?? false;
  const fetchFn = (url: string) => {
    downloads.push(url);
    return Promise.resolve(new Response(corrupt ? 'khác' : Buffer.from('%PDF yêu cầu')));
  };
  const root = mkdtempSync(join(tmpdir(), 'apm-runs-'));
  cleanups.push(remote.cleanup, () => rmSync(root, { recursive: true, force: true }));
  const transitions: Array<Record<string, unknown>> = [];
  const runs: Array<string | null> = [];
  const events: RunEvent[] = [];
  const finishes: RunFinish[] = [];
  const completes: Array<{ runId: string; result: RunResult } & RunChecks> = [];
  const puts: Array<{ upload: ArtifactUpload; body: string }> = [];
  const order: string[] = [];
  const api: ApiClient = {
    transition: (_id, body) => {
      transitions.push(body);
      const status = body['event'] === 'start' ? (opts.startStatus ?? 200) : 200;
      return Promise.resolve({ ok: status === 200, status });
    },
    repoAccess: () =>
      opts.accessFails
        ? Promise.reject(new Error('Dự án chưa có repo'))
        : Promise.resolve({
            cloneUrl: remote.url,
            token: 'ghs_t',
            expiresAt: '2026-12-27T09:00:00.000Z',
            branch: `agent/${TASK}`,
            skills:
              opts.skills && !opts.skills.noSkillsToken
                ? {
                    cloneUrl: skillsRemote.url,
                    token: 'ghs_skills',
                    expiresAt: '2026-12-27T09:00:00.000Z',
                  }
                : null,
          }),
    openRun: () => (opts.openFails ? Promise.reject(new Error('runs 409')) : Promise.resolve(ctx)),
    postEvents: (_id, ev) => {
      if (opts.eventsFailOnce) {
        opts.eventsFailOnce = false;
        return Promise.reject(new Error('events 502'));
      }
      events.push(...ev);
      return Promise.resolve({ cancelRequested: opts.cancelFromApi ?? false });
    },
    requestUploads: (runId, files) =>
      Promise.resolve(
        files.map((f) => ({
          path: f.path,
          url: `https://s3.test/${runId}/${f.path}`,
          contentType: 'text/markdown',
        })),
      ),
    putArtifact: (upload, body) => {
      order.push(`put:${upload.path}`);
      if (opts.putFails) return Promise.reject(new Error('upload docs/a.md 403'));
      puts.push({ upload, body: body.toString() });
      return Promise.resolve();
    },
    completeRun: (runId, result, checks) => {
      order.push('complete');
      if (opts.completeFails) return Promise.reject(new Error('complete 502'));
      completes.push({ runId, result, ...checks });
      return Promise.resolve({
        taskStatus: 'awaiting_review',
        prUrl: 'https://github.com/o/r/pull/1',
      });
    },
    finishRun: (_id, body) => {
      order.push('finish');
      finishes.push(body);
      return opts.finishFails ? Promise.reject(new Error('finish 500')) : Promise.resolve();
    },
  };
  const logs: string[] = [];
  const watchers = new Map<string, () => void>();
  const deps: RunDeps = {
    api,
    workspacesDir: root,
    heartbeat: { setRun: (t) => void runs.push(t) },
    executor: committing,
    log: (m) => void logs.push(m),
    cancels: {
      watch: (runId, cb) => {
        watchers.set(runId, cb);
        return () => watchers.delete(runId);
      },
    },
    flushMs: 20,
    fetch: fetchFn,
  };
  return {
    downloads,
    remote,
    root,
    transitions,
    runs,
    events,
    finishes,
    completes,
    puts,
    order,
    deps,
    logs,
    watchers,
  };
}

const texts = (ev: RunEvent[]) => ev.map((e) => e.text).join('\n');

describe('runJob (RUN-03, RUN-04): start → mở run → clone → Claude → artifact → push → đóng run → hoàn tất', () => {
  it('DoD: thành công → artifact đã upload, branch có commit (không có .agent/), run đóng với token/cost, API hoàn tất', async () => {
    const h = harness();
    await runJob(JOB, 'job-1', h.deps);
    expect(h.transitions).toEqual([{ event: 'start' }]);
    expect(h.completes).toEqual([
      {
        runId: RUN_ID,
        result: {
          summary: 'Đã phân tích',
          open_questions: [{ text: 'Q?', blocking: false }],
          artifacts: [{ path: 'docs/a.md', type: 'doc' }],
        },
      },
    ]);
    expect(h.puts).toEqual([
      {
        upload: {
          path: 'docs/a.md',
          url: `https://s3.test/${RUN_ID}/docs/a.md`,
          contentType: 'text/markdown',
        },
        body: '# A',
      },
    ]);
    // Upload trước, đóng run, rồi mới hoàn tất (API kiểm artifact + mở PR).
    expect(h.order).toEqual(['put:docs/a.md', 'finish', 'complete']);
    expect(h.remote.branches()).toContain(`agent/${TASK}`);
    expect(h.remote.files(`agent/${TASK}`).sort()).toEqual(['README.md', 'out.md']);
    expect(texts(h.events)).toContain('đã upload 1 artifact');
    expect(h.logs.join('\n')).toMatch(/hoàn tất → awaiting_review, PR https/);
    expect(h.finishes).toEqual([
      { exitStatus: 'success', tokensIn: 7, tokensOut: 3, costUsd: 0.5 },
    ]);
    expect(texts(h.events)).toMatch(/clone/);
    expect(texts(h.events)).toContain('token *** không được lộ');
    expect(h.events.map((e) => e.seq)).toEqual(h.events.map((_, i) => i));
    expect(readdirSync(h.root)).toEqual([]);
    expect(h.runs).toEqual([TASK, null]);
    expect(h.watchers.size).toBe(0);
  });

  it('start bị từ chối → bỏ job, không mở run', async () => {
    const h = harness({ startStatus: 409 });
    await runJob(JOB, 'job-2', h.deps);
    expect(h.transitions).toEqual([{ event: 'start' }]);
    expect(h.finishes).toEqual([]);
    expect(h.logs.join('\n')).toMatch(/bỏ job/);
  });

  it('không mở được run → fail(failed), không clone', async () => {
    const h = harness({ openFails: true });
    await runJob(JOB, 'job-3', h.deps);
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.remote.branches()).toEqual(['main']);
    expect(h.logs.join('\n')).toMatch(/runs 409/);
  });

  it('lỗi giữa chừng (repo-access) → log lỗi, đóng run failed, fail(failed), dọn workspace', async () => {
    const h = harness({ accessFails: true });
    await runJob(JOB, 'job-4', h.deps);
    expect(h.finishes[0]).toMatchObject({ exitStatus: 'failed', tokensIn: 0, tokensOut: 0 });
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.events.some((e) => e.kind === 'error' && e.text.includes('Dự án chưa có repo'))).toBe(
      true,
    );
    expect(existsSync(join(h.root, 'job-4'))).toBe(false);
    expect(h.runs).toEqual([TASK, null]);
  });

  it('Claude timeout → đóng run timeout, fail(timeout), không push', async () => {
    const h = harness();
    await runJob(JOB, 'job-5', {
      ...h.deps,
      executor: () =>
        Promise.resolve({ status: 'timeout', usage: { tokensIn: 1, tokensOut: 1 }, costUsd: null }),
    });
    expect(h.finishes[0]?.exitStatus).toBe('timeout');
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'timeout' });
    expect(h.remote.branches()).toEqual(['main']);
  });

  it('PM cancel qua Redis → executor nhận tín hiệu → cancelled', async () => {
    const h = harness();
    await runJob(JOB, 'job-6', {
      ...h.deps,
      executor: (ctx) =>
        new Promise((resolve) => {
          ctx.onCancel(() =>
            resolve({ status: 'cancelled', usage: { tokensIn: 0, tokensOut: 0 }, costUsd: null }),
          );
          setTimeout(() => {
            // Redis và phản hồi API cùng báo huỷ: chỉ xử lý một lần
            h.watchers.get(RUN_ID)?.();
            h.watchers.get(RUN_ID)?.();
          }, 30);
        }),
    });
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'cancelled' });
  });

  it('cancel qua phản hồi của API (dự phòng khi lỡ pub/sub); đăng ký sau vẫn nhận ngay', async () => {
    const h = harness({ cancelFromApi: true });
    await runJob(JOB, 'job-7', {
      ...h.deps,
      cancels: undefined,
      executor: async (ctx) => {
        ctx.sink.push('text', 'bắt đầu');
        await new Promise((r) => setTimeout(r, 100));
        return new Promise((resolve) =>
          ctx.onCancel(() =>
            resolve({ status: 'cancelled', usage: { tokensIn: 0, tokensOut: 0 }, costUsd: null }),
          ),
        );
      },
    });
    expect(h.finishes[0]?.exitStatus).toBe('cancelled');
  });

  it('workspace trùng → failed, không xoá thư mục của job kia', async () => {
    const h = harness();
    mkdirSync(join(h.root, 'job-8'));
    await runJob(JOB, 'job-8', h.deps);
    expect(existsSync(join(h.root, 'job-8'))).toBe(true);
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
  });

  it('không đóng được run → vẫn báo transition, ghi log; lỗi không phải Error', async () => {
    const h = harness({ finishFails: true });
    await runJob(JOB, 'job-9', { ...h.deps, executor: () => Promise.reject('hỏng') });
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.logs.join('\n')).toMatch(/finish 500/);
    expect(texts(h.events)).toContain('hỏng');
  });

  it('API nhận log tạm lỗi → ghi log runner, gửi lại sau, không mất dòng nào', async () => {
    const h = harness({ eventsFailOnce: true });
    await runJob(JOB, 'job-10', h.deps);
    expect(h.logs.join('\n')).toMatch(/events 502/);
    expect(h.events.map((e) => e.seq)).toEqual(h.events.map((_, i) => i));
    expect(h.completes).toHaveLength(1);
  });

  it('agent không ghi result.json → run failed, không push, fail(failed)', async () => {
    const h = harness();
    await runJob(JOB, 'job-11', { ...h.deps, executor: agent({ result: null }) });
    expect(h.finishes[0]?.exitStatus).toBe('failed');
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.remote.branches()).toEqual(['main']);
    expect(h.completes).toEqual([]);
    expect(texts(h.events)).toContain('Agent chưa ghi .agent/result.json');
  });

  it('result.json sai (artifact khai mà không có) → run failed, có log lỗi rõ', async () => {
    const h = harness();
    await runJob(JOB, 'job-12', {
      ...h.deps,
      executor: agent({ result: { summary: 'x', artifacts: [{ path: 'nope.md', type: 'doc' }] } }),
    });
    expect(h.finishes[0]?.exitStatus).toBe('failed');
    expect(texts(h.events)).toContain('Thiếu artifact nope.md');
  });

  it('không có artifact → không xin URL upload; vẫn push và hoàn tất', async () => {
    const h = harness();
    await runJob(JOB, 'job-13', { ...h.deps, executor: agent({ result: { summary: 'x' } }) });
    expect(h.order).toEqual(['finish', 'complete']);
    expect(h.remote.branches()).toContain(`agent/${TASK}`);
  });

  it('upload lỗi → run failed, không push', async () => {
    const h = harness({ putFails: true });
    await runJob(JOB, 'job-14', h.deps);
    expect(h.finishes[0]?.exitStatus).toBe('failed');
    expect(h.remote.branches()).toEqual(['main']);
    expect(texts(h.events)).toContain('upload docs/a.md 403');
  });

  it('API không hoàn tất được (GitHub lỗi) → ghi log, fail(failed) để retry', async () => {
    const h = harness({ completeFails: true });
    await runJob(JOB, 'job-15', h.deps);
    expect(h.finishes[0]?.exitStatus).toBe('success');
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.logs.join('\n')).toMatch(/không hoàn tất được: complete 502/);
  });

  it('RUN-05: đĩa ≥ 80% → cảnh báo trong log, vẫn chạy', async () => {
    const h = harness();
    await runJob(JOB, 'job-16', {
      ...h.deps,
      disk: () => Promise.resolve({ usedPct: 85.2, freeBytes: 3e9, totalBytes: 2e10 }),
      diskLimits: { warnPct: 80, refusePct: 90 },
    });
    expect(texts(h.events)).toMatch(/Đĩa workspace đã dùng 85%/);
    expect(h.completes).toHaveLength(1);
  });

  it('RUN-05: đĩa ≥ 90% → không clone, đóng run failed, fail(failed) để retry sau', async () => {
    const h = harness();
    await runJob(JOB, 'job-17', {
      ...h.deps,
      disk: () => Promise.resolve({ usedPct: 93, freeBytes: 1e9, totalBytes: 2e10 }),
      diskLimits: { warnPct: 80, refusePct: 90 },
    });
    expect(h.events.some((e) => e.kind === 'error' && /Đĩa workspace đầy 93%/.test(e.text))).toBe(
      true,
    );
    expect(h.finishes[0]?.exitStatus).toBe('failed');
    expect(h.transitions.at(-1)).toEqual({ event: 'fail', reason: 'failed' });
    expect(h.remote.branches()).toEqual(['main']);
    expect(readdirSync(h.root)).toEqual([]);
    expect(h.logs.join('\n')).toMatch(/đĩa/i);
  });

  it('RUN-05: agent viết file nhưng không commit được → runner tự commit trước khi push, ghi info', async () => {
    const h = harness();
    h.deps.executor = (ctx) => {
      writeFileSync(join(ctx.dir, 'note.md'), '# ghi chú');
      mkdirSync(join(ctx.dir, '.agent', 'artifacts', 'docs'), { recursive: true });
      writeFileSync(join(ctx.dir, '.agent', 'artifacts', 'docs', 'a.md'), '# A');
      writeFileSync(join(ctx.dir, '.agent', 'result.json'), JSON.stringify(RESULT));
      return Promise.resolve({
        status: 'success',
        usage: { tokensIn: 1, tokensOut: 1 },
        costUsd: 0,
      });
    };
    await runJob(JOB, 'job-auto', h.deps);
    expect(h.remote.files(`agent/${TASK}`).sort()).toEqual(['README.md', 'note.md']);
    expect(texts(h.events)).toMatch(/runner tự commit/);
    expect(h.completes).toHaveLength(1);
  });

  it('RUN-05: agent đã commit hết → runner không tự commit', async () => {
    const h = harness();
    await runJob(JOB, 'job-clean', h.deps);
    expect(texts(h.events)).not.toMatch(/runner tự commit/);
  });

  it('SKL-01 DoD: nạp skill đúng SHA đã ghim (repo skills đã sang v2 vẫn dùng v1), ghi notes', async () => {
    const h = harness({ skills: {} });
    let seen = '';
    const base = h.deps.executor;
    h.deps.executor = (c) => {
      seen = readFileSync(join(c.dir, '.claude', 'skills', 'req-clarify', 'SKILL.md'), 'utf8');
      return base(c);
    };
    await runJob(JOB, 'job-skill', h.deps);
    expect(seen).toBe('# req-clarify v1');
    expect(texts(h.events)).toMatch(/không tăng version/);
    expect(texts(h.events)).toMatch(/đã nạp skill req-clarify 1\.0\.0 \([0-9a-f]{7}\)/);
    expect(texts(h.events)).not.toContain('ghs_skills');
    // .claude/skills/ không lọt vào commit của dự án
    expect(h.remote.files(`agent/${TASK}`).sort()).toEqual(['README.md', 'out.md']);
    expect(h.completes).toHaveLength(1);
  });

  it('SKL-01: ngữ cảnh có skill nhưng không có token repo skills → run failed, không chạy Claude', async () => {
    const h = harness({ skills: { noSkillsToken: true } });
    let ran = false;
    h.deps.executor = () => {
      ran = true;
      return Promise.resolve({
        status: 'success',
        usage: { tokensIn: 0, tokensOut: 0 },
        costUsd: 0,
      });
    };
    await runJob(JOB, 'job-skill-2', h.deps);
    expect(ran).toBe(false);
    expect(h.finishes[0]?.exitStatus).toBe('failed');
    expect(texts(h.events)).toMatch(/token repo skills/);
  });

  it('SKL-02: đồng bộ file yêu cầu + Q&A vào repo (runner tự commit) trước khi Claude chạy', async () => {
    const h = harness({ inputs: {} });
    let seen: string[] = [];
    const base = h.deps.executor;
    h.deps.executor = (c) => {
      seen = [
        readFileSync(join(c.dir, 'docs/requirements/original/brief.pdf'), 'utf8'),
        readFileSync(join(c.dir, 'docs/requirements/qa.md'), 'utf8'),
      ];
      return base(c);
    };
    await runJob(JOB, 'job-inputs', h.deps);
    expect(seen[0]).toBe('%PDF yêu cầu');
    expect(seen[1]).toContain('**SSO?**');
    expect(h.downloads).toEqual(['https://s3.test/req/brief.pdf?sig=x']);
    expect(texts(h.events)).toContain(
      'đã đồng bộ 1 file yêu cầu, 1 câu hỏi vào docs/requirements/',
    );
    expect(texts(h.events)).not.toContain('sig=x');
    expect(h.remote.files(`agent/${TASK}`).sort()).toEqual([
      'README.md',
      'docs/requirements/original/brief.pdf',
      'docs/requirements/qa.md',
      'out.md',
    ]);
    expect(h.completes).toHaveLength(1);
  });

  it('SKL-03: run kickoff-docs → kiểm docs/01-kickoff/stories/*.feature, gửi kèm complete, ghi log', async () => {
    // Skill khác (req-clarify): không kiểm story.
    const h = harness();
    await runJob(JOB, 'job-stories', h.deps);
    expect(h.completes[0]).not.toHaveProperty('storyCheck');

    const h2 = harness();
    const base2 = h2.deps.executor;
    h2.deps.executor = (c) => {
      const dir = join(c.dir, 'docs/01-kickoff/stories');
      mkdirSync(join(dir, 'don-hang'), { recursive: true });
      writeFileSync(
        join(dir, 'dat-hang.feature'),
        '@must\nFeature: Đặt hàng\n  Scenario: COD\n    Given giỏ có hàng\n    When đặt\n    Then có đơn\n',
      );
      writeFileSync(
        join(dir, 'don-hang', 'huy.feature'),
        '@should\nFeature: Huỷ đơn\n  Scenario: huỷ\n    Given đơn mới\n',
      );
      writeFileSync(join(dir, 'ghi-chu.md'), 'không phải story');
      return base2(c);
    };
    const kickoff = { ...CTX, task: { ...CTX.task, skill: 'kickoff-docs', phase: 'P1' as const } };
    h2.deps.api.openRun = () => Promise.resolve(kickoff);
    await runJob(JOB, 'job-stories-2', h2.deps);
    expect(h2.completes[0]?.storyCheck).toEqual({
      total: 2,
      withAc: 1,
      problems: [
        {
          path: 'docs/01-kickoff/stories/don-hang/huy.feature',
          message: 'Scenario "huỷ" (dòng 3) thiếu When, Then',
        },
      ],
      warnings: [],
    });
    expect(texts(h2.events)).toContain('kiểm story: 1/2 story có Given/When/Then');
    expect(h2.completes[0]).not.toHaveProperty('designCheck');
  });

  it('SKL-05: run system-design → kiểm docs/02-design (Mermaid + OpenAPI), gửi kèm complete', async () => {
    const h = harness();
    await runJob(JOB, 'job-design-0', h.deps);
    expect(h.completes[0]).not.toHaveProperty('designCheck');

    const h2 = harness();
    const base2 = h2.deps.executor;
    h2.deps.executor = (c) => {
      const dir = join(c.dir, 'docs/02-design');
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'c4.md'),
        '```mermaid\nflowchart LR\n  A-->B\n```\n\n```mermaid\nBAD\n```\n',
      );
      writeFileSync(join(dir, 'openapi.yaml'), 'openapi: 3.1.0\n');
      return base2(c);
    };
    const rendered: string[] = [];
    h2.deps.design = {
      render: (code) => {
        rendered.push(code);
        return Promise.resolve(code === 'BAD' ? 'Parse error' : null);
      },
      lint: () =>
        Promise.resolve([
          { severity: 'error', line: 1, code: 'oas3-schema', message: 'thiếu info' },
        ]),
    };
    const design = { ...CTX, task: { ...CTX.task, skill: 'system-design', phase: 'P2' as const } };
    h2.deps.api.openRun = () => Promise.resolve(design);
    await runJob(JOB, 'job-design', h2.deps);
    expect(rendered).toEqual(['flowchart LR\n  A-->B', 'BAD']);
    expect(h2.completes[0]?.designCheck).toMatchObject({
      diagrams: 2,
      rendered: 1,
      openapi: { path: 'docs/02-design/openapi.yaml', found: true, errors: 1, warnings: 0 },
    });
    expect(h2.completes[0]).not.toHaveProperty('storyCheck');
    expect(texts(h2.events)).toContain(
      'kiểm thiết kế: 1/2 sơ đồ Mermaid render được, openapi.yaml 1 error, 0 warning',
    );
  });

  it('SKL-06: run ui-design → build CSS + chụp mock trước khi push, ảnh có trong branch, gửi mockCheck', async () => {
    const h = harness();
    const base = h.deps.executor;
    h.deps.executor = (c) => {
      const s = join(c.dir, 'docs/01-kickoff/stories');
      mkdirSync(s, { recursive: true });
      writeFileSync(
        join(s, 'a.feature'),
        '@must\nFeature: A\n  Scenario: s\n    Given a\n    When b\n    Then c\n',
      );
      const m = join(c.dir, 'design/mockups');
      mkdirSync(m, { recursive: true });
      writeFileSync(join(m, 'a.html'), '<meta name="story" content="a.feature">');
      return base(c);
    };
    h.deps.mock = {
      buildCss: (root) => {
        mkdirSync(join(root, 'assets'), { recursive: true });
        writeFileSync(join(root, 'assets/app.css'), 'h1{}');
        return Promise.resolve(null);
      },
      capture: (_root, jobs) => {
        for (const j of jobs) {
          mkdirSync(dirname(j.out), { recursive: true });
          writeFileSync(j.out, 'PNG');
        }
        return Promise.resolve(jobs.map(() => null));
      },
      render: () => Promise.resolve(null),
    };
    const ui = { ...CTX, task: { ...CTX.task, skill: 'ui-design', phase: 'P2' as const } };
    h.deps.api.openRun = () => Promise.resolve(ui);
    await runJob(JOB, 'job-mock', h.deps);
    expect(h.remote.files(`agent/${TASK}`)).toEqual(
      expect.arrayContaining([
        'design/mockups/a.html',
        'design/mockups/assets/app.css',
        'design/mockups/screenshots/a-desktop.png',
        'design/mockups/screenshots/a-mobile.png',
      ]),
    );
    expect(h.completes[0]?.mockCheck).toMatchObject({
      screens: 1,
      shots: 2,
      shotsOk: 2,
      storiesRequired: 1,
      storiesCovered: 1,
    });
    expect(h.completes[0]).not.toHaveProperty('designCheck');
    expect(texts(h.events)).toContain(
      'kiểm mock: 1/1 story có màn hình, 1 màn hình, chụp được 2/2 ảnh, 0/0 sơ đồ render được',
    );
    expect(texts(h.events)).toContain('đã commit CSS và ảnh chụp mock UI');
  });

  it('SKL-02: file tải về sai sha256 → run failed, không chạy Claude', async () => {
    const h = harness({ inputs: { corrupt: true } });
    let ran = false;
    h.deps.executor = () => {
      ran = true;
      return Promise.resolve({
        status: 'success',
        usage: { tokensIn: 0, tokensOut: 0 },
        costUsd: 0,
      });
    };
    await runJob(JOB, 'job-inputs-bad', h.deps);
    expect(ran).toBe(false);
    expect(texts(h.events)).toMatch(/Brief\.pdf.*sha256/);
    expect(h.finishes[0]?.exitStatus).toBe('failed');
  });
});
