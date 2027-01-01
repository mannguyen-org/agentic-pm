/**
 * Kết quả một lần chạy agent (RUN-04): đọc `.agent/result.json`, kiểm tra artifact agent khai báo
 * (3a: chỉ file trong `.agent/artifacts/`), dựng nội dung PR. Hàm thuần.
 */
import { z } from 'zod';
import { designCheckMarkdown, designCheckSchema, type DesignCheck } from './design-check.js';
import { mockCheckMarkdown, mockCheckSchema, type MockCheck } from './mock-check.js';
import { storyCheckMarkdown, storyCheckSchema, type StoryCheck } from './story-check.js';

/** Khớp enum ArtifactType trong Prisma. */
export const ARTIFACT_TYPES = ['doc', 'diagram', 'mock', 'report', 'test'] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** Thư mục kết quả của agent trong workspace; runner loại khỏi git. */
export const AGENT_DIR = '.agent';
export const RESULT_FILE = '.agent/result.json';
export const ARTIFACTS_DIR = '.agent/artifacts';

export const ARTIFACT_LIMITS = {
  maxFiles: 50,
  maxFileBytes: 20 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  maxPathLength: 200,
} as const;

const CONTENT_TYPES: Record<string, string> = {
  md: 'text/markdown',
  mmd: 'text/plain',
  txt: 'text/plain',
  csv: 'text/csv',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  html: 'text/html',
  json: 'application/json',
  xml: 'application/xml',
  pdf: 'application/pdf',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

export function artifactContentType(path: string): string {
  return CONTENT_TYPES[ext(path)] ?? 'application/octet-stream';
}

/** Đường dẫn tương đối trong `.agent/artifacts/`: không thoát ra ngoài, chỉ đuôi cho phép. */
export const artifactPathSchema = z
  .string()
  .max(ARTIFACT_LIMITS.maxPathLength)
  .refine(
    (p) => p.split('/').every((s) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(s)),
    'Đường dẫn artifact không hợp lệ (tương đối, không "..", chỉ chữ số . _ -)',
  )
  .refine(
    (p) => p.includes('.') && ext(p) in CONTENT_TYPES,
    `Đuôi file artifact phải là: ${Object.keys(CONTENT_TYPES).join(', ')}`,
  );

const uniquePaths = (items: Array<{ path: string }>) =>
  new Set(items.map((i) => i.path)).size === items.length;

/**
 * Agent hay ghi path kèm thư mục (`.agent/artifacts/x.md`, `./x.md`, đường dẫn tuyệt đối trong
 * workspace). Chỉ bỏ phần tiền tố đó; phần còn lại vẫn qua artifactPathSchema (không thoát được ra ngoài).
 */
export function normalizeArtifactPath(p: unknown): unknown {
  if (typeof p !== 'string') return p;
  const marker = `${ARTIFACTS_DIR}/`;
  const i = p.lastIndexOf(marker);
  let s = i === 0 || (i > 0 && p[i - 1] === '/') ? p.slice(i + marker.length) : p;
  while (s.startsWith('./')) s = s.slice(2);
  return s;
}

const artifactRefSchema = z.object({
  path: z.preprocess(normalizeArtifactPath, artifactPathSchema),
  type: z.enum(ARTIFACT_TYPES),
});

/** SKL-02: câu hỏi là chuỗi (non-blocking) hoặc { text, blocking }. */
const openQuestionSchema = z.preprocess(
  (q) => (typeof q === 'string' ? { text: q } : q),
  z
    .object({
      text: z.string().trim().min(1).max(2000),
      blocking: z.boolean().default(false),
    })
    .strict(),
);

export const runResultSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  tests_added: z.number().int().min(0).optional(),
  coverage: z.number().min(0).max(100).optional(),
  open_questions: z.array(openQuestionSchema).max(20).default([]),
  artifacts: z
    .array(artifactRefSchema)
    .max(ARTIFACT_LIMITS.maxFiles)
    .refine(uniquePaths, 'Artifact trùng đường dẫn')
    .default([]),
});
export type RunResult = z.infer<typeof runResultSchema>;

const issues = (e: z.ZodError) =>
  e.issues.map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; ');

/** Đọc nội dung result.json. `pr_url` của agent bị bỏ qua: API tự mở PR (1a). */
export function parseRunResult(
  raw: string,
): { ok: true; result: RunResult } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: `result.json không phải JSON hợp lệ: ${(e as Error).message}` };
  }
  const r = runResultSchema.safeParse(json);
  return r.success
    ? { ok: true, result: r.data }
    : { ok: false, error: `result.json sai: ${issues(r.error)}` };
}

/** Khoá object trên Garage: dự án → run → đường dẫn artifact. */
export function artifactObjectKey(projectId: string, runId: string, path: string): string {
  return `projects/${projectId}/runs/${runId}/artifacts/${path}`;
}

/** Runner xin URL upload (2a). */
export const artifactUploadRequestSchema = z
  .object({
    files: z
      .array(
        artifactRefSchema
          .extend({ size: z.number().int().min(1).max(ARTIFACT_LIMITS.maxFileBytes) })
          .strict(),
      )
      .min(1)
      .max(ARTIFACT_LIMITS.maxFiles)
      .refine(uniquePaths, 'Artifact trùng đường dẫn')
      .refine(
        (fs) => fs.reduce((n, f) => n + f.size, 0) <= ARTIFACT_LIMITS.maxTotalBytes,
        'Tổng dung lượng artifact vượt giới hạn',
      ),
  })
  .strict();
export type ArtifactUploadRequest = z.infer<typeof artifactUploadRequestSchema>;

export interface ArtifactUpload {
  path: string;
  url: string;
  contentType: string;
}

/** Runner báo run thành công kèm kết quả đã kiểm tra. */
export const runCompleteSchema = z
  .object({
    result: runResultSchema,
    storyCheck: storyCheckSchema.optional(),
    designCheck: designCheckSchema.optional(),
    mockCheck: mockCheckSchema.optional(),
  })
  .strict();
export type RunComplete = z.infer<typeof runCompleteSchema>;

/** Tiêu đề và mô tả PR do API mở (1a). */
export function pullRequestText(o: {
  taskId: string;
  taskTitle: string;
  runId: string;
  agentRole: string;
  result: RunResult;
  storyCheck?: StoryCheck | undefined;
  designCheck?: DesignCheck | undefined;
  mockCheck?: MockCheck | undefined;
}): { title: string; body: string } {
  const r = o.result;
  const lines = ['## Tóm tắt', '', r.summary, ''];
  const facts: string[] = [];
  if (r.tests_added !== undefined) facts.push(`- Test thêm: ${r.tests_added}`);
  if (r.coverage !== undefined) facts.push(`- Coverage: ${r.coverage}%`);
  if (facts.length) lines.push('## Kiểm thử', '', ...facts, '');
  if (r.open_questions.length) {
    lines.push(
      '## Câu hỏi mở',
      '',
      ...r.open_questions.map((q) => `- ${q.blocking ? '**[blocking]** ' : ''}${q.text}`),
      '',
    );
  }
  if (o.storyCheck) lines.push(...storyCheckMarkdown(o.storyCheck));
  if (o.designCheck) lines.push(...designCheckMarkdown(o.designCheck));
  if (o.mockCheck) lines.push(...mockCheckMarkdown(o.mockCheck));
  if (r.artifacts.length) {
    lines.push('## Artifact', '', ...r.artifacts.map((a) => `- \`${a.path}\` (${a.type})`), '');
  }
  lines.push('---', `Task \`${o.taskId}\` · run \`${o.runId}\` · tạo bởi Agentic PM Studio`);
  return { title: `[${o.agentRole}] ${o.taskTitle}`.slice(0, 200), body: lines.join('\n') };
}
