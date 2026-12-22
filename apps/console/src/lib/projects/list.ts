import { gateOfPhase, type PhaseCode } from '@agentic-pm/shared';
import type { ProjectListItemDto } from '@/api/generated/model';
import type { Tone } from '@/components/ui/tone';

export type ProjectFilter = 'active' | 'waiting' | 'paused' | 'done' | 'all';

export const FILTERS: ReadonlyArray<{ key: ProjectFilter; label: string }> = [
  { key: 'active', label: 'Đang chạy' },
  { key: 'waiting', label: 'Chờ anh' },
  { key: 'paused', label: 'Tạm dừng' },
  { key: 'done', label: 'Đã xong' },
  { key: 'all', label: 'Tất cả' },
];

const waiting = (p: ProjectListItemDto) =>
  p.status !== 'done' && p.pendingGates + p.pendingReviews > 0;

const MATCH: Record<ProjectFilter, (p: ProjectListItemDto) => boolean> = {
  active: (p) => p.status === 'active',
  waiting,
  paused: (p) => p.status === 'paused',
  done: (p) => p.status === 'done',
  all: () => true,
};

/** Bỏ dấu, chữ thường: "Hệ thống" khớp "he thong". */
const fold = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

export function countByFilter(items: readonly ProjectListItemDto[]): Record<ProjectFilter, number> {
  const out = { active: 0, waiting: 0, paused: 0, done: 0, all: 0 };
  for (const f of FILTERS) out[f.key] = items.filter(MATCH[f.key]).length;
  return out;
}

export function filterProjects(
  items: readonly ProjectListItemDto[],
  filter: ProjectFilter,
  query: string,
): ProjectListItemDto[] {
  const q = fold(query.trim());
  return items.filter(
    (p) =>
      MATCH[filter](p) && (!q || fold(`${p.code} ${p.name} ${p.customer?.name ?? ''}`).includes(q)),
  );
}

/** Nhãn trạng thái của thẻ: việc PM cần làm được ưu tiên hơn trạng thái chung. */
export function projectLook(p: ProjectListItemDto): { label: string; tone: Tone } {
  if (p.status === 'done') return { label: 'đã xong', tone: 'green' };
  if (p.status === 'paused') return { label: 'tạm dừng', tone: 'gray' };
  if (p.pendingGates > 0) return { label: 'chờ gate', tone: 'orange' };
  if (p.pendingReviews > 0) return { label: 'chờ duyệt', tone: 'orange' };
  if (p.openBlockingQuestions > 0) return { label: 'đợi khách', tone: 'gray' };
  return { label: 'đang chạy', tone: 'blue' };
}

/** Một dòng nêu việc cần làm tiếp; rỗng khi không có gì chờ. */
export function projectNote(p: ProjectListItemDto): string {
  if (p.status === 'done') return '';
  const parts: string[] = [];
  if (p.pendingGates > 0) {
    const gate = gateOfPhase(p.currentPhase as PhaseCode);
    parts.push(`${gate ?? 'Gate'} chờ anh duyệt`);
  }
  if (p.pendingReviews > 0) parts.push(`${p.pendingReviews} task chờ duyệt`);
  if (parts.length === 0 && p.openBlockingQuestions > 0)
    parts.push(`${p.openBlockingQuestions} câu hỏi blocking chờ khách`);
  return parts.join(' · ');
}
