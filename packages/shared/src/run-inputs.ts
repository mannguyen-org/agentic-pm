/**
 * SKL-02: đầu vào của agent ngoài repo: file yêu cầu PM upload (Garage) và Q&A của dự án.
 * API gửi kèm ngữ cảnh run; runner tải về đúng chỗ trong repo trước khi Claude chạy. Hàm thuần.
 */
import { z } from 'zod';

export const REQUIREMENTS_DIR = 'docs/requirements';
export const ORIGINAL_DIR = `${REQUIREMENTS_DIR}/original`;
export const QA_FILE = `${REQUIREMENTS_DIR}/qa.md`;

/** Tên file an toàn trong ORIGINAL_DIR: không thư mục, không bắt đầu bằng dấu chấm. */
const LOCAL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,119}$/;

export const requirementInputSchema = z
  .object({
    id: z.uuid(),
    filename: z.string().min(1),
    path: z.string().regex(LOCAL_NAME_RE, 'tên file không hợp lệ'),
    contentType: z.string().min(1),
    size: z.number().int().min(0),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Presigned GET, ngắn hạn. Không đưa vào prompt. */
    url: z.url(),
  })
  .strict();
export type RequirementInput = z.infer<typeof requirementInputSchema>;

export const questionInputSchema = z
  .object({
    id: z.uuid(),
    text: z.string(),
    blocking: z.boolean(),
    status: z.enum(['open', 'sent', 'answered']),
    answer: z.string().nullable(),
  })
  .strict();
export type QuestionInput = z.infer<typeof questionInputSchema>;

export const runInputsSchema = z
  .object({
    requirementFiles: z.array(requirementInputSchema).max(50).default([]),
    questions: z.array(questionInputSchema).max(500).default([]),
  })
  .strict();
export type RunInputs = z.infer<typeof runInputsSchema>;

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** id → tên file trong ORIGINAL_DIR (bỏ dấu, chữ thường, trùng thì thêm 8 ký tự đầu của id). */
export function requirementLocalNames(
  files: ReadonlyArray<{ id: string; filename: string }>,
): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const f of files) {
    const dot = f.filename.lastIndexOf('.');
    const rawExt = dot > 0 ? f.filename.slice(dot + 1) : '';
    const ext = /^[A-Za-z0-9]{1,10}$/.test(rawExt) ? `.${rawExt.toLowerCase()}` : '';
    const base = (slug(ext ? f.filename.slice(0, dot) : f.filename) || 'file').slice(0, 80);
    const short = f.id.slice(0, 8).toLowerCase();
    let name = base === 'file' ? `file-${short}${ext}` : `${base}${ext}`;
    if (used.has(name)) name = `${base}-${short}${ext}`;
    used.add(name);
    out.set(f.id, name);
  }
  return out;
}

const bullet = (q: QuestionInput) => `- **${q.text.trim()}** \`${q.id.slice(0, 8)}\``;
const quote = (s: string) =>
  s
    .trim()
    .split('\n')
    .map((l) => `  > ${l}`)
    .join('\n');

/** Nội dung QA_FILE: câu hỏi của dự án và câu trả lời của khách (qua PM). */
export function renderQaMarkdown(questions: readonly QuestionInput[]): string {
  const lines = [
    '# Hỏi & đáp yêu cầu',
    '',
    '_Do Agentic PM đồng bộ trước mỗi lần chạy. Không sửa tay: PM nhập câu trả lời trên Console._',
    '',
  ];
  if (questions.length === 0) return `${lines.join('\n')}Chưa có câu hỏi nào.\n`;
  const answered = questions.filter((q) => q.status === 'answered' && q.answer);
  const pending = questions.filter((q) => !answered.includes(q));
  const groups: Array<[string, QuestionInput[]]> = [
    ['Blocking, chưa có câu trả lời', pending.filter((q) => q.blocking)],
    ['Chưa có câu trả lời', pending.filter((q) => !q.blocking)],
    ['Đã trả lời', answered],
  ];
  for (const [title, qs] of groups) {
    if (qs.length === 0) continue;
    lines.push(`## ${title}`, '');
    for (const q of qs) {
      lines.push(bullet(q) + (q.blocking && title === 'Đã trả lời' ? ' (blocking)' : ''));
      if (q.answer && q.status === 'answered') lines.push(quote(q.answer));
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
