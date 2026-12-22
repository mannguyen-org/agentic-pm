/**
 * UI-05: logic thuần của màn hình duyệt (không React): chia artifact thành đoạn có số dòng
 * nguồn để comment, đọc patch của PR, kiểm tra và đóng gói quyết định gửi API-06.
 */
import type { ReviewDecisionDto } from '@/api/generated/model';

export interface MdBlock {
  /** Dòng nguồn, đánh số từ 1, gồm cả hai đầu. */
  from: number;
  to: number;
  text: string;
  mermaid: boolean;
}

const FENCE = /^\s*(```|~~~)\s*([\w-]*)/;
const HEADING = /^\s{0,3}#{1,6}\s/;

/** Đoạn = các dòng liền nhau; heading đứng riêng; khối code giữ nguyên cả dòng trống. */
export function markdownBlocks(src: string): MdBlock[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: MdBlock[] = [];
  let cur: { from: number; lines: string[]; mermaid: boolean } | null = null;
  const flush = (to: number) => {
    if (cur) out.push({ from: cur.from, to, text: cur.lines.join('\n'), mermaid: cur.mermaid });
    cur = null;
  };
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const no = i + 1;
    if (fence) {
      cur?.lines.push(line);
      if (line.trim().startsWith(fence)) {
        fence = null;
        flush(no);
      }
      return;
    }
    const f = FENCE.exec(line);
    if (f) {
      flush(no - 1);
      fence = f[1] ?? '```';
      cur = { from: no, lines: [line], mermaid: f[2] === 'mermaid' };
      return;
    }
    if (line.trim() === '') {
      flush(no - 1);
      return;
    }
    if (HEADING.test(line)) {
      flush(no - 1);
      out.push({ from: no, to: no, text: line, mermaid: false });
      return;
    }
    if (!cur) cur = { from: no, lines: [], mermaid: false };
    cur.lines.push(line);
  });
  flush(lines.length);
  return out;
}

export type ViewerKind = 'markdown' | 'mermaid' | 'text';

export function viewerKind(path: string): ViewerKind {
  const p = path.toLowerCase();
  if (p.endsWith('.md') || p.endsWith('.markdown')) return 'markdown';
  if (p.endsWith('.mmd') || p.endsWith('.mermaid')) return 'mermaid';
  return 'text';
}

export interface DiffLine {
  kind: 'hunk' | 'ctx' | 'add' | 'del';
  text: string;
  old: number | null;
  new: number | null;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parsePatch(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  let o = 0;
  let n = 0;
  for (const raw of patch.split('\n')) {
    const h = HUNK.exec(raw);
    if (h) {
      o = Number(h[1]);
      n = Number(h[2]);
      out.push({ kind: 'hunk', text: raw, old: null, new: null });
    } else if (raw.startsWith('+')) {
      out.push({ kind: 'add', text: raw.slice(1), old: null, new: n++ });
    } else if (raw.startsWith('-')) {
      out.push({ kind: 'del', text: raw.slice(1), old: o++, new: null });
    } else if (raw.startsWith(' ')) {
      out.push({ kind: 'ctx', text: raw.slice(1), old: o++, new: n++ });
    }
    // "\ No newline at end of file" và dòng lạ: bỏ qua.
  }
  return out;
}

export interface DraftComment {
  artifactId: string;
  from: number;
  to: number;
  quote: string;
  body: string;
}

export type Decision = 'approve' | 'changes' | 'reject';

const FEEDBACK_MAX = 20_000;
const COMMENTS_MAX = 100;
const QUOTE_MAX = 500;

export function decisionError(
  kind: Decision,
  feedback: string,
  comments: readonly DraftComment[],
): string | null {
  const fb = feedback.trim();
  if (fb.length > FEEDBACK_MAX) return 'Nhận xét tối đa 20.000 ký tự';
  if (comments.length > COMMENTS_MAX) return 'Tối đa 100 comment mỗi lần duyệt';
  if (kind === 'reject' && !fb) return 'Cần ghi lý do từ chối';
  if (kind === 'changes' && !fb && comments.length === 0) {
    return 'Cần ghi cần sửa gì hoặc thêm comment';
  }
  return null;
}

export function buildDecision(
  feedback: string,
  comments: readonly DraftComment[],
): ReviewDecisionDto {
  const fb = feedback.trim();
  const out: ReviewDecisionDto = {};
  if (fb) out.feedback = fb;
  if (comments.length > 0) {
    out.comments = comments.map((c) => {
      const quote = c.quote.slice(0, QUOTE_MAX);
      return {
        artifactId: c.artifactId,
        anchor: c.from === c.to ? { line: c.from, quote } : { from: c.from, to: c.to, quote },
        body: c.body.trim(),
      };
    });
  }
  return out;
}
