import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_LIMITS,
  artifactContentType,
  artifactObjectKey,
  artifactUploadRequestSchema,
  parseRunResult,
  pullRequestText,
  runCompleteSchema,
} from './run-result.js';

const ok = (v: unknown) => parseRunResult(JSON.stringify(v));

describe('parseRunResult', () => {
  it('đọc đủ trường, bỏ qua trường lạ, mặc định mảng rỗng', () => {
    const r = ok({ summary: '  Đã viết PRD  ', extra: 1 });
    expect(r).toEqual({
      ok: true,
      result: { summary: 'Đã viết PRD', open_questions: [], artifacts: [] },
    });
  });

  it('giữ tests_added, coverage, open_questions, artifacts', () => {
    const r = ok({
      summary: 'x',
      pr_url: 'https://github.com/o/r/pull/1',
      tests_added: 3,
      coverage: 87.5,
      open_questions: ['Dùng SSO?'],
      artifacts: [{ path: 'docs/prd.md', type: 'doc' }],
    });
    expect(r.ok && r.result).toEqual({
      summary: 'x',
      tests_added: 3,
      coverage: 87.5,
      open_questions: [{ text: 'Dùng SSO?', blocking: false }],
      artifacts: [{ path: 'docs/prd.md', type: 'doc' }],
    });
  });

  it('JSON hỏng → lỗi rõ', () => {
    const r = parseRunResult('{not json');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/JSON/);
  });

  it('không phải object → lỗi ở gốc', () => {
    const r = parseRunResult('[]');
    expect(!r.ok && r.error).toMatch(/\(gốc\)/);
  });

  it('thiếu summary → lỗi nêu tên trường', () => {
    const r = ok({ open_questions: [] });
    expect(!r.ok && r.error).toMatch(/summary/);
  });

  it.each([
    ['../secret.md', 'thoát thư mục'],
    ['/etc/passwd.md', 'tuyệt đối'],
    ['a//b.md', 'đoạn rỗng'],
    ['a/./b.md', 'dấu chấm'],
    ['run.sh', 'đuôi không cho phép'],
    ['noext', 'không có đuôi'],
    ['có dấu.md', 'ký tự lạ'],
    [`${'a'.repeat(201)}.md`, 'quá dài'],
  ])('artifact path %s bị từ chối (%s)', (path) => {
    expect(ok({ summary: 'x', artifacts: [{ path, type: 'doc' }] }).ok).toBe(false);
  });

  it.each([
    ['.agent/artifacts/report.md', 'report.md'],
    ['./.agent/artifacts/sub/b.md', 'sub/b.md'],
    ['/workspaces/job-1/.agent/artifacts/c.md', 'c.md'],
    ['./d.md', 'd.md'],
  ])('RUN-05: artifact path %s chuẩn hoá thành %s (agent hay ghi kèm thư mục)', (path, want) => {
    const r = ok({ summary: 'x', artifacts: [{ path, type: 'report' }] });
    expect(r.ok && r.result.artifacts[0]?.path).toBe(want);
  });

  it.each([
    '.agent/artifacts/../secret.md',
    '/workspaces/job-1/.agent/result.json',
    '/etc/passwd.md',
  ])('RUN-05: chuẩn hoá không mở đường thoát thư mục: %s vẫn bị từ chối', (path) => {
    expect(ok({ summary: 'x', artifacts: [{ path, type: 'doc' }] }).ok).toBe(false);
  });

  it('RUN-05: chỉ bỏ tiền tố .agent/artifacts/ khi đứng đầu một đoạn; path không phải chuỗi bị từ chối', () => {
    const r = ok({ summary: 'x', artifacts: [{ path: 'my.agent/artifacts/a.md', type: 'doc' }] });
    expect(r.ok && r.result.artifacts[0]?.path).toBe('my.agent/artifacts/a.md');
    expect(ok({ summary: 'x', artifacts: [{ path: 42, type: 'doc' }] }).ok).toBe(false);
  });

  it('artifact type lạ bị từ chối', () => {
    expect(ok({ summary: 'x', artifacts: [{ path: 'a.md', type: 'code' }] }).ok).toBe(false);
  });

  it('artifact trùng path bị từ chối', () => {
    const a = { path: 'a.md', type: 'doc' };
    const r = ok({ summary: 'x', artifacts: [a, a] });
    expect(!r.ok && r.error).toMatch(/trùng/);
  });

  it('quá số artifact / câu hỏi cho phép', () => {
    const many = Array.from({ length: ARTIFACT_LIMITS.maxFiles + 1 }, (_, i) => ({
      path: `f${i}.md`,
      type: 'doc',
    }));
    expect(ok({ summary: 'x', artifacts: many }).ok).toBe(false);
    expect(ok({ summary: 'x', open_questions: Array(21).fill('q') }).ok).toBe(false);
  });
});

describe('artifactContentType', () => {
  it.each([
    ['a.md', 'text/markdown'],
    ['a.MMD', 'text/plain'],
    ['d/a.svg', 'image/svg+xml'],
    ['a.png', 'image/png'],
    ['a.pdf', 'application/pdf'],
    ['a.json', 'application/json'],
    ['a.xml', 'application/xml'],
    ['a.jpeg', 'image/jpeg'],
    ['a.yml', 'text/yaml'],
  ])('%s → %s', (p, ct) => {
    expect(artifactContentType(p)).toBe(ct);
  });

  it('đuôi lạ → octet-stream', () => {
    expect(artifactContentType('a.bin')).toBe('application/octet-stream');
  });
});

describe('artifactObjectKey', () => {
  it('gom theo dự án và run', () => {
    expect(artifactObjectKey('p1', 'r1', 'docs/prd.md')).toBe(
      'projects/p1/runs/r1/artifacts/docs/prd.md',
    );
  });
});

describe('artifactUploadRequestSchema', () => {
  const file = { path: 'a.md', type: 'doc', size: 10 };

  it('hợp lệ', () => {
    expect(artifactUploadRequestSchema.safeParse({ files: [file] }).success).toBe(true);
  });

  it('file quá lớn hoặc rỗng', () => {
    const big = { ...file, size: ARTIFACT_LIMITS.maxFileBytes + 1 };
    expect(artifactUploadRequestSchema.safeParse({ files: [big] }).success).toBe(false);
    expect(artifactUploadRequestSchema.safeParse({ files: [{ ...file, size: 0 }] }).success).toBe(
      false,
    );
  });

  it('tổng dung lượng vượt giới hạn', () => {
    const n = Math.ceil(ARTIFACT_LIMITS.maxTotalBytes / ARTIFACT_LIMITS.maxFileBytes) + 1;
    const files = Array.from({ length: n }, (_, i) => ({
      path: `f${i}.md`,
      type: 'doc',
      size: ARTIFACT_LIMITS.maxFileBytes,
    }));
    const r = artifactUploadRequestSchema.safeParse({ files });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/Tổng/);
  });

  it('trùng path hoặc danh sách rỗng', () => {
    expect(artifactUploadRequestSchema.safeParse({ files: [file, file] }).success).toBe(false);
    expect(artifactUploadRequestSchema.safeParse({ files: [] }).success).toBe(false);
  });
});

describe('runCompleteSchema', () => {
  it('nhận result đã chuẩn hoá', () => {
    const r = runCompleteSchema.safeParse({ result: { summary: 'x' } });
    expect(r.success && r.data.result.artifacts).toEqual([]);
  });

  it('không nhận trường lạ ở ngoài', () => {
    expect(runCompleteSchema.safeParse({ result: { summary: 'x' }, other: 1 }).success).toBe(false);
  });

  it('SKL-03: nhận kèm kết quả kiểm story (tuỳ chọn)', () => {
    const storyCheck = { total: 2, withAc: 2, problems: [], warnings: [] };
    const r = runCompleteSchema.safeParse({ result: { summary: 'x' }, storyCheck });
    expect(r.success && r.data.storyCheck).toEqual(storyCheck);
    expect(
      runCompleteSchema.safeParse({ result: { summary: 'x' }, storyCheck: { total: -1 } }).success,
    ).toBe(false);
  });

  it('SKL-05: nhận kèm kết quả kiểm thiết kế (tuỳ chọn)', () => {
    const designCheck = {
      diagrams: 3,
      rendered: 3,
      openapi: { path: 'docs/02-design/openapi.yaml', found: true, errors: 0, warnings: 2 },
      problems: [],
      warnings: [],
    };
    const r = runCompleteSchema.safeParse({ result: { summary: 'x' }, designCheck });
    expect(r.success && r.data.designCheck).toEqual(designCheck);
    expect(
      runCompleteSchema.safeParse({ result: { summary: 'x' }, designCheck: { diagrams: 1 } })
        .success,
    ).toBe(false);
  });

  it('SKL-06: nhận kèm kết quả kiểm mock UI (tuỳ chọn)', () => {
    const mockCheck = {
      screens: 2,
      shots: 4,
      shotsOk: 4,
      storiesRequired: 2,
      storiesCovered: 2,
      diagrams: 1,
      rendered: 1,
      uncovered: [],
      problems: [],
      warnings: [],
    };
    const r = runCompleteSchema.safeParse({ result: { summary: 'x' }, mockCheck });
    expect(r.success && r.data.mockCheck).toEqual(mockCheck);
    expect(
      runCompleteSchema.safeParse({ result: { summary: 'x' }, mockCheck: { screens: 1 } }).success,
    ).toBe(false);
  });
});

describe('pullRequestText', () => {
  const base = {
    taskId: 't1',
    taskTitle: 'Viết PRD',
    runId: 'r1',
    agentRole: 'ba',
    result: {
      summary: 'Đã viết PRD',
      open_questions: [],
      artifacts: [],
    },
  };

  it('tiêu đề có vai trò agent, thân có tóm tắt và id', () => {
    const t = pullRequestText(base);
    expect(t.title).toBe('[ba] Viết PRD');
    expect(t.body).toContain('Đã viết PRD');
    expect(t.body).toContain('t1');
    expect(t.body).toContain('r1');
    expect(t.body).not.toContain('Câu hỏi mở');
  });

  it('liệt kê test, coverage, câu hỏi mở, artifact', () => {
    const t = pullRequestText({
      ...base,
      result: {
        summary: 's',
        tests_added: 2,
        coverage: 90,
        open_questions: [
          { text: 'Q1?', blocking: false },
          { text: 'Q2?', blocking: true },
        ],
        artifacts: [{ path: 'd.mmd', type: 'diagram' }],
      },
    });
    expect(t.body).toContain('Test thêm: 2');
    expect(t.body).toContain('Coverage: 90%');
    expect(t.body).toContain('- Q1?');
    expect(t.body).toContain('- **[blocking]** Q2?');
    expect(t.body).toContain('`d.mmd` (diagram)');
  });

  it('SKL-03: có kết quả kiểm story → thêm mục Kiểm story', () => {
    const t = pullRequestText({
      ...base,
      storyCheck: {
        total: 2,
        withAc: 1,
        problems: [{ path: 'b.feature', message: 'Scenario "s" (dòng 2) thiếu Then' }],
        warnings: [],
      },
    });
    expect(t.body).toContain('## Kiểm story (Gherkin)');
    expect(t.body).toContain('❌ 1/2 story');
    expect(t.body).toContain('- `b.feature`: Scenario "s" (dòng 2) thiếu Then');
    expect(pullRequestText(base).body).not.toContain('Kiểm story');
  });

  it('SKL-05: có kết quả kiểm thiết kế → thêm mục Kiểm thiết kế', () => {
    const t = pullRequestText({
      ...base,
      designCheck: {
        diagrams: 2,
        rendered: 1,
        openapi: { path: 'docs/02-design/openapi.yaml', found: true, errors: 0, warnings: 0 },
        problems: [
          { path: 'docs/02-design/c4.md', message: 'sơ đồ ở dòng 5 không render được: x' },
        ],
        warnings: [],
      },
    });
    expect(t.body).toContain('## Kiểm thiết kế (Mermaid, OpenAPI)');
    expect(t.body).toContain('❌ 1/2 sơ đồ Mermaid render được');
    expect(pullRequestText(base).body).not.toContain('Kiểm thiết kế');
  });

  it('SKL-06: có kết quả kiểm mock → thêm mục Kiểm mock UI', () => {
    const t = pullRequestText({
      ...base,
      mockCheck: {
        screens: 2,
        shots: 4,
        shotsOk: 4,
        storiesRequired: 2,
        storiesCovered: 2,
        diagrams: 1,
        rendered: 1,
        uncovered: [],
        problems: [],
        warnings: [],
      },
    });
    expect(t.body).toContain('## Kiểm mock UI');
    expect(t.body).toContain('✅ 2/2 story @must/@should có màn hình mock');
    expect(pullRequestText(base).body).not.toContain('Kiểm mock UI');
  });

  it('cắt tiêu đề dài', () => {
    const t = pullRequestText({ ...base, taskTitle: 'x'.repeat(300) });
    expect(t.title.length).toBeLessThanOrEqual(200);
  });
});

describe('open_questions (SKL-02): chuỗi hoặc { text, blocking }', () => {
  it('chuẩn hoá về { text, blocking }, blocking mặc định false', () => {
    const r = parseRunResult(
      JSON.stringify({
        summary: 's',
        open_questions: ['A?', { text: 'B?', blocking: true }, { text: 'C?' }],
      }),
    );
    expect(r.ok && r.result.open_questions).toEqual([
      { text: 'A?', blocking: false },
      { text: 'B?', blocking: true },
      { text: 'C?', blocking: false },
    ]);
  });

  it('object thiếu text hoặc blocking sai kiểu → lỗi', () => {
    for (const q of [{ blocking: true }, { text: 'x', blocking: 'yes' }, { text: '' }]) {
      expect(parseRunResult(JSON.stringify({ summary: 's', open_questions: [q] })).ok).toBe(false);
    }
  });
});
