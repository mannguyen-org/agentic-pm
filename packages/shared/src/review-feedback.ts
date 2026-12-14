/**
 * Review của PM (API-06): vị trí comment trên artifact và đóng gói feedback
 * thành markdown cho lớp 5 của context agent (design 10.1).
 */
import { z } from 'zod';

const pct = z.number().min(0).max(100);
const lineNo = z.number().int().min(1);
const quote = z.string().max(500).optional();

/** Vị trí comment (lựa chọn 3a): một dòng, khoảng dòng, hoặc vùng (% trên mock). */
export const reviewAnchorSchema = z.union([
  z.object({ line: lineNo, quote }).strict(),
  z
    .object({ from: lineNo, to: lineNo, quote })
    .strict()
    .refine((a) => a.from <= a.to, { message: 'from phải ≤ to' }),
  z
    .object({
      region: z
        .object({ x: pct, y: pct, w: pct, h: pct })
        .strict()
        .refine((r) => r.x + r.w <= 100 && r.y + r.h <= 100, { message: 'vùng vượt ra ngoài' }),
      quote,
    })
    .strict(),
]);
export type ReviewAnchor = z.infer<typeof reviewAnchorSchema>;

export function describeAnchor(anchor: ReviewAnchor | null): string {
  if (!anchor) return 'chung';
  if ('line' in anchor) return `dòng ${anchor.line}`;
  if ('region' in anchor) {
    const r = anchor.region;
    return `vùng x ${r.x}%, y ${r.y}%, rộng ${r.w}%, cao ${r.h}%`;
  }
  return anchor.from === anchor.to ? `dòng ${anchor.from}` : `dòng ${anchor.from}–${anchor.to}`;
}

export interface FeedbackComment {
  artifact: { path: string; version: number } | null;
  anchor: ReviewAnchor | null;
  body: string;
}

export interface FeedbackRound {
  reviewer: string;
  decidedAt: Date;
  feedback: string | null;
  comments: readonly FeedbackComment[];
}

const indent = (text: string) => text.replace(/\n/g, '\n  ');

function renderComment(c: FeedbackComment): string {
  const quoted = c.anchor?.quote ? `\n  > ${indent(c.anchor.quote)}` : '';
  return `- ${describeAnchor(c.anchor)}: ${indent(c.body)}${quoted}`;
}

function renderRound(round: FeedbackRound, no: number, latest: boolean): string {
  const lines = [
    `## Vòng ${no}${latest ? ' (mới nhất)' : ''} · ${round.decidedAt.toISOString()} · ${round.reviewer}`,
  ];
  if (round.feedback) lines.push('', `**Nhận xét tổng quát:** ${round.feedback}`);
  const groups = new Map<string, FeedbackComment[]>();
  for (const c of round.comments) {
    const title = c.artifact ? `\`${c.artifact.path}\` (v${c.artifact.version})` : 'Nhận xét chung';
    groups.set(title, [...(groups.get(title) ?? []), c]);
  }
  for (const [title, comments] of groups) {
    lines.push('', `### ${title}`, ...comments.map(renderComment));
  }
  return lines.join('\n');
}

/** Gói mọi vòng request changes (lựa chọn 2a), mới nhất trước; rỗng nếu chưa có vòng nào. */
export function buildFeedbackMarkdown(taskTitle: string, rounds: readonly FeedbackRound[]): string {
  if (rounds.length === 0) return '';
  const ordered = [...rounds].sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime());
  const body = ordered
    .map((r, i) => renderRound(r, i + 1, i === ordered.length - 1))
    .reverse()
    .join('\n\n');
  return [
    `# Feedback của PM cho task "${taskTitle}"`,
    '',
    'Sửa theo mọi ý dưới đây. Vòng mới nhất đứng đầu và được ưu tiên nếu mâu thuẫn với vòng cũ.',
    '',
    body,
    '',
  ].join('\n');
}
