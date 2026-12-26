import { describe, expect, it } from 'vitest';
import {
  buildPrompt,
  claudeArgs,
  DEFAULT_ALLOWED_TOOLS,
  GIT_LOCAL_TOOLS,
  type RunContext,
  runContextSchema,
} from './prompt.js';

const CTX: RunContext = {
  runId: '01900000-0000-7000-8000-0000000000aa',
  profile: {
    role: 'analyst',
    name: 'Analyst',
    model: 'claude-sonnet-5-5',
    systemPrompt: 'Bạn là Analyst cẩn thận.',
    allowedTools: ['Read', 'Write'],
    maxTurns: 40,
  },
  task: {
    id: '01900000-0000-7000-8000-00000000000a',
    title: 'Phân tích yêu cầu',
    description: 'Đọc yêu cầu và lập ma trận đầy đủ.',
    skill: 'req-clarify',
    phase: 'P0',
    projectName: 'Shop ABC',
    inputRefs: ['docs/requirements/brief.pdf', { kind: 'question', id: 'q1' }],
    dueDate: '2026-12-31T10:00:00.000Z',
  },
  rework: false,
  attempt: 1,
  feedback: '',
  skill: null,
  notes: [],
  inputs: { requirementFiles: [], questions: [] },
  gates: [],
};

describe('runContextSchema (RUN-03)', () => {
  it('SKL-01: skill ghim theo SHA và ghi chú; API cũ không gửi thì mặc định null, []', () => {
    const pin = { name: 'req-clarify', version: '1.0.0', sha: 'b'.repeat(40) };
    expect(runContextSchema.parse({ ...CTX, skill: pin, notes: ['x'] })).toMatchObject({
      skill: pin,
      notes: ['x'],
    });
    const old: Record<string, unknown> = { ...CTX };
    delete old['skill'];
    delete old['notes'];
    expect(runContextSchema.parse(old)).toMatchObject({ skill: null, notes: [] });
  });

  it('nhận ngữ cảnh hợp lệ, từ chối trường lạ', () => {
    expect(runContextSchema.parse(CTX)).toEqual(CTX);
    expect(() => runContextSchema.parse({ ...CTX, extra: 1 })).toThrow();
    expect(() =>
      runContextSchema.parse({ ...CTX, profile: { ...CTX.profile, maxTurns: 0 } }),
    ).toThrow();
  });
});

describe('SKL-02: inputs (file yêu cầu + Q&A)', () => {
  it('API cũ không gửi → mặc định rỗng', () => {
    const old: Record<string, unknown> = { ...CTX };
    delete old['inputs'];
    expect(runContextSchema.parse(old).inputs).toEqual({ requirementFiles: [], questions: [] });
  });

  it('có file/câu hỏi → prompt chỉ chỗ runner đã đặt chúng; không có → không nhắc', () => {
    const ctx: RunContext = {
      ...CTX,
      inputs: {
        requirementFiles: [
          {
            id: '01900000-0000-7000-8000-0000000000f1',
            filename: 'Brief.pdf',
            path: 'brief.pdf',
            contentType: 'application/pdf',
            size: 10,
            sha256: 'a'.repeat(64),
            url: 'https://s3.example/x',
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
    const { prompt } = buildPrompt(ctx, null);
    expect(prompt).toContain('## Yêu cầu & Q&A');
    expect(prompt).toContain('docs/requirements/original/brief.pdf');
    expect(prompt).toContain('docs/requirements/qa.md (1 câu hỏi, 1 blocking chưa trả lời)');
    expect(prompt).not.toContain('https://s3.example');
    expect(buildPrompt(CTX, null).prompt).not.toContain('## Yêu cầu & Q&A');

    const filesOnly = buildPrompt(
      { ...ctx, inputs: { ...ctx.inputs, questions: [] } },
      null,
    ).prompt;
    expect(filesOnly).toContain('docs/requirements/original/brief.pdf');
    expect(filesOnly).not.toContain('qa.md (');
  });
});

describe('SKL-04: trạng thái gate các phase trước', () => {
  const P1: RunContext = {
    ...CTX,
    task: { ...CTX.task, phase: 'P1', skill: 'kickoff-docs' },
    gates: [{ code: 'G1', status: 'approved', decidedAt: '2026-12-24T08:33:00.000Z' }],
  };

  it('API cũ không gửi → mặc định rỗng; từ chối gate sai mã hoặc sai trạng thái', () => {
    const old: Record<string, unknown> = { ...CTX };
    delete old['gates'];
    expect(runContextSchema.parse(old).gates).toEqual([]);
    expect(runContextSchema.parse(P1).gates).toEqual(P1.gates);
    expect(() =>
      runContextSchema.parse({
        ...P1,
        gates: [{ code: 'G9', status: 'approved', decidedAt: null }],
      }),
    ).toThrow();
    expect(() =>
      runContextSchema.parse({ ...P1, gates: [{ code: 'G1', status: 'done', decidedAt: null }] }),
    ).toThrow();
  });

  it('gate đã duyệt → prompt nói rõ đã duyệt, ngày duyệt, artifact là đầu vào chính thức', () => {
    const { prompt } = buildPrompt(P1, null);
    expect(prompt).toContain('## Trạng thái gate');
    expect(prompt).toContain('- G1: đã duyệt (24/12/2026)');
    expect(prompt).toContain('Artifact của phase đã qua gate duyệt là đầu vào chính thức');
    const rework = buildPrompt({ ...P1, rework: true, attempt: 2, feedback: 'Sửa PRD' }, null);
    expect(rework.prompt.indexOf('## Trạng thái gate')).toBeLessThan(
      rework.prompt.indexOf('# Feedback'),
    );
  });

  it('gate mở hoặc bị từ chối → ghi đúng trạng thái; ngày giờ theo múi giờ Việt Nam', () => {
    const { prompt } = buildPrompt(
      {
        ...P1,
        gates: [
          { code: 'G1', status: 'approved', decidedAt: '2026-12-24T18:30:00.000Z' },
          { code: 'G2', status: 'rejected', decidedAt: '2026-12-26T01:00:00.000Z' },
          { code: 'G3', status: 'open', decidedAt: null },
        ],
      },
      null,
    );
    expect(prompt).toContain('- G1: đã duyệt (25/12/2026)');
    expect(prompt).toContain('- G2: bị từ chối (26/12/2026)');
    expect(prompt).toContain('- G3: chưa duyệt');
  });

  it('không có gate → không nhắc', () => {
    expect(buildPrompt(CTX, null).prompt).not.toContain('Trạng thái gate');
  });
});

describe('buildPrompt: ghép 5 lớp (design 10.1)', () => {
  it('lớp 1 profile → system prompt, kèm luật chung của runner', () => {
    const p = buildPrompt(CTX, null);
    expect(p.systemPrompt).toContain('Bạn là Analyst cẩn thận.');
    expect(p.systemPrompt).toMatch(/không đọc.*secret/i);
    expect(p.systemPrompt).toContain('.agent/result.json');
  });

  it('profile không có system prompt → chỉ còn luật chung', () => {
    const p = buildPrompt({ ...CTX, profile: { ...CTX.profile, systemPrompt: '  ' } }, null);
    expect(p.systemPrompt.startsWith('#')).toBe(true);
  });

  it('lớp 2 skill: có SKILL.md thì chèn nguyên văn, chưa có thì ghi chú', () => {
    expect(buildPrompt(CTX, '# req-clarify\nLàm A rồi B').prompt).toContain('Làm A rồi B');
    expect(buildPrompt(CTX, null).prompt).toMatch(/Chưa có SKILL\.md cho skill `req-clarify`/);
  });

  it('lớp 3 dự án: nhắc đọc CLAUDE.md của repo', () => {
    expect(buildPrompt(CTX, null).prompt).toContain('CLAUDE.md');
    expect(buildPrompt(CTX, null).prompt).toContain('Shop ABC');
  });

  it('lớp 4 task: tiêu đề, mô tả, input, deadline, phase', () => {
    const { prompt } = buildPrompt(CTX, null);
    expect(prompt).toContain('Phân tích yêu cầu');
    expect(prompt).toContain('Đọc yêu cầu và lập ma trận đầy đủ.');
    expect(prompt).toContain('docs/requirements/brief.pdf');
    expect(prompt).toContain('"kind":"question"');
    expect(prompt).toContain('2026-12-31T10:00:00.000Z');
    expect(prompt).toContain('P0');
  });

  it('task không mô tả, không input, không deadline', () => {
    const { prompt } = buildPrompt(
      { ...CTX, task: { ...CTX.task, description: '', inputRefs: [], dueDate: null } },
      null,
    );
    expect(prompt).toContain('(không có mô tả)');
    expect(prompt).not.toContain('## Input');
    expect(prompt).not.toContain('Deadline');
  });

  it('lớp 5 feedback: chỉ khi rework, kèm lần chạy', () => {
    expect(buildPrompt(CTX, null).prompt).not.toContain('Feedback của PM');
    const { prompt } = buildPrompt(
      { ...CTX, rework: true, attempt: 2, feedback: '- Thiếu mục bảo mật' },
      null,
    );
    expect(prompt).toContain('Feedback của PM');
    expect(prompt).toContain('- Thiếu mục bảo mật');
    expect(prompt).toContain('lần chạy 2');
  });

  it('thứ tự lớp: skill → dự án → task → feedback', () => {
    const { prompt } = buildPrompt({ ...CTX, rework: true, feedback: 'FB' }, 'SKILLDOC');
    const order = ['SKILLDOC', 'CLAUDE.md', 'Phân tích yêu cầu', 'FB'].map((s) =>
      prompt.indexOf(s),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe('claudeArgs: lệnh headless (design 10.2)', () => {
  it('stream-json, max-turns, model, allowedTools, system prompt; prompt đi qua stdin', () => {
    const args = claudeArgs(CTX, 'SYS');
    expect(args.slice(0, 1)).toEqual(['-p']);
    expect(args).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose']));
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    expect(at('--max-turns')).toBe('40');
    expect(at('--model')).toBe('claude-sonnet-5-5');
    expect(at('--allowedTools')).toBe(['Read', 'Write', ...GIT_LOCAL_TOOLS].join(','));
    expect(at('--append-system-prompt')).toBe('SYS');
    expect(args).not.toContain(CTX.task.description);
  });

  it('profile không khai báo tool → bộ mặc định an toàn', () => {
    const args = claudeArgs({ ...CTX, profile: { ...CTX.profile, allowedTools: [] } }, 'S');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe(DEFAULT_ALLOWED_TOOLS.join(','));
  });

  it('RUN-05: mọi profile đều được git cục bộ để tự commit (không push), không trùng lặp', () => {
    expect(GIT_LOCAL_TOOLS).toEqual([
      'Bash(git status:*)',
      'Bash(git diff:*)',
      'Bash(git add:*)',
      'Bash(git commit:*)',
      'Bash(git log:*)',
    ]);
    expect(GIT_LOCAL_TOOLS.join(',')).not.toMatch(/push/);
    const tools = (allowedTools: string[]) => {
      const args = claudeArgs({ ...CTX, profile: { ...CTX.profile, allowedTools } }, 'S');
      return (args[args.indexOf('--allowedTools') + 1] ?? '').split(',');
    };
    expect(tools(['Read'])).toEqual(['Read', ...GIT_LOCAL_TOOLS]);
    expect(tools(['Read', 'Bash(git add:*)']).sort()).toEqual(['Read', ...GIT_LOCAL_TOOLS].sort());
    expect(DEFAULT_ALLOWED_TOOLS).toEqual(expect.arrayContaining([...GIT_LOCAL_TOOLS]));
  });
});
