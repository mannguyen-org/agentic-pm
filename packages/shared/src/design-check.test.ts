import { describe, expect, it } from 'vitest';
import {
  DESIGN_CHECK_SKILLS,
  DESIGN_DIR,
  OPENAPI_PATH,
  designCheckMarkdown,
  designCheckSchema,
  designPassed,
  extractMermaid,
  summarizeDesign,
  type DesignInput,
} from './design-check.js';

const MD = `# C4 Container

Mô tả.

\`\`\`mermaid
flowchart LR
  user[Khách] --> web[Web]
\`\`\`

\`\`\`ts
const x = 1;
\`\`\`

~~~mermaid
sequenceDiagram
  A->>B: hi
~~~

    \`\`\`mermaid
    erDiagram
      USER ||--o{ ORDER : places
    \`\`\`
`;

describe('extractMermaid (SKL-05): tách khối Mermaid trong markdown', () => {
  it('lấy khối ```mermaid và ~~~mermaid kèm số dòng mở khối, bỏ khối ngôn ngữ khác', () => {
    const b = extractMermaid('docs/02-design/c4.md', MD);
    expect(b.map((x) => x.line)).toEqual([5, 14, 19]);
    expect(b[0]).toEqual({
      path: 'docs/02-design/c4.md',
      line: 5,
      code: 'flowchart LR\n  user[Khách] --> web[Web]',
    });
    expect(b[1]?.code).toBe('sequenceDiagram\n  A->>B: hi');
  });

  it('khối thụt lề: bỏ phần thụt chung', () => {
    const b = extractMermaid('a.md', MD);
    expect(b[2]?.code).toBe('erDiagram\n  USER ||--o{ ORDER : places');
  });

  it('file .mmd: cả file là một sơ đồ, dòng 1', () => {
    expect(extractMermaid('docs/02-design/erd.mmd', 'erDiagram\n  A ||--|| B : x\n')).toEqual([
      { path: 'docs/02-design/erd.mmd', line: 1, code: 'erDiagram\n  A ||--|| B : x' },
    ]);
  });

  it('khối chưa đóng vẫn được lấy tới cuối file (để render báo lỗi), khối rỗng bị bỏ', () => {
    const b = extractMermaid('a.md', '```mermaid\n```\n\n```mermaid\nflowchart TD\n  A-->B\n');
    expect(b).toEqual([{ path: 'a.md', line: 4, code: 'flowchart TD\n  A-->B' }]);
  });

  it('CRLF', () => {
    expect(
      extractMermaid('a.md', '```mermaid\r\nflowchart TD\r\n  A-->B\r\n```\r\n')[0]?.code,
    ).toBe('flowchart TD\n  A-->B');
  });
});

const ok: DesignInput = {
  diagrams: [
    { block: { path: 'docs/02-design/c4.md', line: 5, code: 'x' }, error: null },
    { block: { path: 'docs/02-design/erd.md', line: 3, code: 'y' }, error: null },
  ],
  openapi: { path: OPENAPI_PATH, found: true, issues: [] },
};

describe('summarizeDesign (SKL-05)', () => {
  it('đạt: mọi sơ đồ render, có openapi.yaml, 0 error', () => {
    const c = summarizeDesign(ok);
    expect(c).toEqual({
      diagrams: 2,
      rendered: 2,
      openapi: { path: OPENAPI_PATH, found: true, errors: 0, warnings: 0 },
      problems: [],
      warnings: [],
    });
    expect(designCheckSchema.parse(c)).toEqual(c);
    expect(designPassed(c)).toBe(true);
  });

  it('sơ đồ lỗi + lỗi Spectral → problems có file và dòng; warning Spectral → warnings', () => {
    const c = summarizeDesign({
      diagrams: [
        ...ok.diagrams.slice(0, 1),
        {
          block: { path: 'docs/02-design/seq.md', line: 12, code: 'z' },
          error: 'Parse error on line 2:\n...\nExpecting X\n  at stack',
        },
      ],
      openapi: {
        path: OPENAPI_PATH,
        found: true,
        issues: [
          {
            severity: 'error',
            line: 8,
            code: 'operation-operationId',
            message: 'Thiếu operationId',
          },
          { severity: 'warning', line: 2, code: 'info-contact', message: 'Thiếu contact' },
        ],
      },
    });
    expect(c.rendered).toBe(1);
    expect(c.openapi).toEqual({ path: OPENAPI_PATH, found: true, errors: 1, warnings: 1 });
    expect(c.problems).toEqual([
      {
        path: 'docs/02-design/seq.md',
        message: 'sơ đồ ở dòng 12 không render được: Parse error on line 2:',
      },
      { path: OPENAPI_PATH, message: 'dòng 8: [operation-operationId] Thiếu operationId' },
    ]);
    expect(c.warnings).toEqual([
      { path: OPENAPI_PATH, message: 'dòng 2: [info-contact] Thiếu contact' },
    ]);
    expect(designPassed(c)).toBe(false);
  });

  it('không có sơ đồ nào và không có openapi.yaml → hai problem, không đạt', () => {
    const c = summarizeDesign({
      diagrams: [],
      openapi: { path: OPENAPI_PATH, found: false, issues: [] },
    });
    expect(c.problems).toEqual([
      { path: DESIGN_DIR, message: 'chưa có sơ đồ Mermaid nào' },
      { path: OPENAPI_PATH, message: 'chưa có file openapi.yaml' },
    ]);
    expect(designPassed(c)).toBe(false);
  });

  it('cắt tối đa 200 dòng mỗi loại, message tối đa 500 ký tự', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      block: { path: 'a.md', line: i + 1, code: 'x' },
      error: 'e'.repeat(800),
    }));
    const c = summarizeDesign({ diagrams: many, openapi: ok.openapi });
    expect(c.problems).toHaveLength(200);
    expect(c.problems[0]?.message.length).toBeLessThanOrEqual(500);
    expect(() => designCheckSchema.parse(c)).not.toThrow();
  });

  it('schema từ chối rendered > diagrams', () => {
    expect(() => designCheckSchema.parse({ ...summarizeDesign(ok), rendered: 3 })).toThrow();
  });
});

describe('designCheckMarkdown (SKL-05): mục trong PR', () => {
  it('đạt', () => {
    const md = designCheckMarkdown(summarizeDesign(ok)).join('\n');
    expect(md).toContain('## Kiểm thiết kế (Mermaid, OpenAPI)');
    expect(md).toContain('✅ 2/2 sơ đồ Mermaid render được');
    expect(md).toContain('✅ `docs/02-design/openapi.yaml`: Spectral 0 error, 0 warning');
  });

  it('trượt: liệt kê lỗi', () => {
    const md = designCheckMarkdown(
      summarizeDesign({ diagrams: [], openapi: { path: OPENAPI_PATH, found: false, issues: [] } }),
    ).join('\n');
    expect(md).toContain('❌ 0/0 sơ đồ Mermaid render được');
    expect(md).toContain('❌ Chưa có `docs/02-design/openapi.yaml`');
    expect(md).toContain('- `docs/02-design`: chưa có sơ đồ Mermaid nào');
  });

  it('chỉ áp dụng cho skill system-design', () => {
    expect(DESIGN_CHECK_SKILLS).toEqual(['system-design']);
  });
});
