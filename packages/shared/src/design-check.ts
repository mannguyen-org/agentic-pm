/**
 * SKL-05: kiểm đầu ra thiết kế (docs/02-design) sau mỗi run system-design.
 * DoD: mọi sơ đồ Mermaid render được, openapi.yaml qua Spectral với 0 error.
 * Runner tách khối Mermaid, render bằng mmdc, lint OpenAPI; API ghi kết quả vào PR. Hàm thuần.
 */
import { z } from 'zod';

export const DESIGN_DIR = 'docs/02-design';
export const OPENAPI_PATH = `${DESIGN_DIR}/openapi.yaml`;
/** Skill có đầu ra thiết kế cần kiểm. */
export const DESIGN_CHECK_SKILLS: readonly string[] = ['system-design'];

export interface MermaidBlock {
  path: string;
  /** Dòng mở khối (1-based); file .mmd là 1. */
  line: number;
  code: string;
}

const FENCE_RE = /^(\s*)(`{3,}|~{3,})\s*mermaid\s*$/;

const dedent = (lines: readonly string[], indent: number): string =>
  lines
    .map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length)))
    .join('\n')
    .trim();

export function extractMermaid(path: string, text: string): MermaidBlock[] {
  const lines = text.split(/\r?\n/);
  if (path.endsWith('.mmd')) {
    const code = lines.join('\n').trim();
    return code ? [{ path, line: 1, code }] : [];
  }
  const blocks: MermaidBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE_RE.exec(lines[i] ?? '');
    if (!open) continue;
    const indent = open[1]?.length ?? 0;
    const fence = open[2] ?? '```';
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const l = (lines[j] ?? '').trim();
      const ch = fence.charAt(0);
      if (l.length >= fence.length && [...l].every((c) => c === ch)) break;
      body.push(lines[j] ?? '');
    }
    const code = dedent(body, indent);
    if (code) blocks.push({ path, line: i + 1, code });
    i = j;
  }
  return blocks;
}

export interface DiagramResult {
  block: MermaidBlock;
  /** null = render được. */
  error: string | null;
}

export interface OpenApiIssue {
  severity: 'error' | 'warning';
  line: number;
  code: string;
  message: string;
}

export interface DesignInput {
  diagrams: readonly DiagramResult[];
  openapi: { path: string; found: boolean; issues: readonly OpenApiIssue[] };
}

const note = z.object({ path: z.string().max(300), message: z.string().max(500) }).strict();

/** Runner gửi kèm POST /runs/:id/complete. */
export const designCheckSchema = z
  .object({
    diagrams: z.number().int().min(0).max(10_000),
    rendered: z.number().int().min(0).max(10_000),
    openapi: z
      .object({
        path: z.string().max(300),
        found: z.boolean(),
        errors: z.number().int().min(0).max(100_000),
        warnings: z.number().int().min(0).max(100_000),
      })
      .strict(),
    problems: z.array(note).max(200),
    warnings: z.array(note).max(200),
  })
  .strict()
  .refine((v) => v.rendered <= v.diagrams, { message: 'rendered lớn hơn diagrams' });
export type DesignCheck = z.infer<typeof designCheckSchema>;

const LIMIT = 200;
const MAX_MESSAGE = 500;
const clip = (s: string): string =>
  s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE - 1)}…` : s;
/** Lỗi mmdc nhiều dòng (kèm stack): giữ dòng đầu không rỗng. */
const firstLine = (s: string): string =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '') ?? 'lỗi không rõ';

export function summarizeDesign(input: DesignInput): DesignCheck {
  const problems: Array<{ path: string; message: string }> = [];
  const warnings: Array<{ path: string; message: string }> = [];
  for (const d of input.diagrams) {
    if (d.error !== null) {
      problems.push({
        path: d.block.path,
        message: clip(`sơ đồ ở dòng ${d.block.line} không render được: ${firstLine(d.error)}`),
      });
    }
  }
  if (input.diagrams.length === 0)
    problems.push({ path: DESIGN_DIR, message: 'chưa có sơ đồ Mermaid nào' });
  const { openapi } = input;
  if (!openapi.found) problems.push({ path: openapi.path, message: 'chưa có file openapi.yaml' });
  for (const i of openapi.issues) {
    const n = { path: openapi.path, message: clip(`dòng ${i.line}: [${i.code}] ${i.message}`) };
    (i.severity === 'error' ? problems : warnings).push(n);
  }
  return {
    diagrams: input.diagrams.length,
    rendered: input.diagrams.filter((d) => d.error === null).length,
    openapi: {
      path: openapi.path,
      found: openapi.found,
      errors: openapi.issues.filter((i) => i.severity === 'error').length,
      warnings: openapi.issues.filter((i) => i.severity === 'warning').length,
    },
    problems: problems.slice(0, LIMIT),
    warnings: warnings.slice(0, LIMIT),
  };
}

export function designPassed(c: DesignCheck): boolean {
  return c.diagrams > 0 && c.rendered === c.diagrams && c.openapi.found && c.openapi.errors === 0;
}

export function designCheckMarkdown(c: DesignCheck): string[] {
  const diagramsOk = c.diagrams > 0 && c.rendered === c.diagrams;
  const o = c.openapi;
  const lines = [
    '## Kiểm thiết kế (Mermaid, OpenAPI)',
    '',
    `- ${diagramsOk ? '✅' : '❌'} ${c.rendered}/${c.diagrams} sơ đồ Mermaid render được`,
    o.found
      ? `- ${o.errors === 0 ? '✅' : '❌'} \`${o.path}\`: Spectral ${o.errors} error, ${o.warnings} warning`
      : `- ❌ Chưa có \`${o.path}\``,
    '',
  ];
  if (c.problems.length) lines.push(...c.problems.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  if (c.warnings.length) {
    lines.push('Cảnh báo:', ...c.warnings.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  }
  return lines;
}
