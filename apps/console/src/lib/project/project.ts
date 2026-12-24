import { PHASE_TEMPLATES, gateReadiness } from '@agentic-pm/shared';
import type { Tone } from '@/components/ui/tone';

/** Logic thuần của trang chi tiết dự án (UI-04). */

export interface BoardTask {
  id: string;
  title: string;
  phase: string;
  status: string;
  agentRole: string;
  priority: string;
  attempt: number;
  lastFailure: string | null;
}

export const BOARD_COLUMNS = [
  { key: 'waiting', title: 'Chờ', statuses: ['draft', 'queued'] },
  { key: 'running', title: 'Đang chạy', statuses: ['running'] },
  { key: 'review', title: 'Chờ duyệt', statuses: ['awaiting_review'] },
  { key: 'fix', title: 'Cần sửa', statuses: ['changes_requested', 'failed', 'blocked'] },
  { key: 'done', title: 'Done', statuses: ['approved', 'rejected'] },
] as const;

export type Chip = { text: string; tone: Tone };

const FAILURE_TEXT: Record<string, string> = {
  failed: 'lỗi',
  timeout: 'quá giờ',
  budget_exceeded: 'hết ngân sách',
  cancelled: 'đã huỷ',
};

export function taskChip(t: BoardTask): Chip | null {
  switch (t.status) {
    case 'draft':
      return { text: 'draft', tone: 'gray' };
    case 'failed':
      return { text: FAILURE_TEXT[t.lastFailure ?? 'failed'] ?? 'lỗi', tone: 'red' };
    case 'blocked':
      return { text: 'bị chặn', tone: 'orange' };
    case 'rejected':
      return { text: 'từ chối', tone: 'red' };
    default:
      return null;
  }
}

const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export type BoardColumn = {
  key: string;
  title: string;
  tasks: (BoardTask & { chip: Chip | null })[];
};

/** Nhóm task vào 5 cột theo mock; `phase` = null là mọi phase. */
export function boardColumns(tasks: readonly BoardTask[], phase: string | null): BoardColumn[] {
  const visible = tasks.filter((t) => phase === null || t.phase === phase);
  return BOARD_COLUMNS.map((c) => ({
    key: c.key,
    title: c.title,
    tasks: visible
      .filter((t) => (c.statuses as readonly string[]).includes(t.status))
      .map((t, i) => ({ t, i }))
      .sort(
        (a, b) =>
          (PRIORITY_RANK[a.t.priority] ?? 9) - (PRIORITY_RANK[b.t.priority] ?? 9) || a.i - b.i,
      )
      .map(({ t }) => ({ ...t, chip: taskChip(t) })),
  }));
}

export interface ChecklistLike {
  key: string;
  item: string;
  checked: boolean;
  auto: boolean;
}
export interface GateLike {
  id: string;
  code: string;
  name: string;
  status: 'open' | 'approved' | 'rejected';
  checklist: ChecklistLike[];
}
export interface PhaseLike {
  id: string;
  code: string;
  status: 'pending' | 'active' | 'awaiting_gate' | 'approved';
  gate: GateLike | null;
}

export type StepState = 'done' | 'current' | 'todo';
export type GateState = 'approved' | 'rejected' | 'waiting' | 'open';

export interface StepItem {
  code: string;
  label: string;
  state: StepState;
  phase: PhaseLike;
  gate: (GateLike & { state: GateState }) | null;
}

export const phaseName = (code: string): string =>
  PHASE_TEMPLATES.find((p) => p.code === code)?.name ?? code;

export function stepperItems(phases: readonly PhaseLike[], current: string): StepItem[] {
  return phases.map((p) => {
    const state: StepState =
      p.status === 'approved' ? 'done' : p.code === current ? 'current' : 'todo';
    const g = p.gate;
    const gateState: GateState | null = !g
      ? null
      : g.status !== 'open'
        ? g.status
        : p.status === 'awaiting_gate'
          ? 'waiting'
          : 'open';
    return {
      code: p.code,
      label: phaseName(p.code),
      state,
      phase: p,
      gate: g && gateState ? { ...g, state: gateState } : null,
    };
  });
}

/** Điều kiện approve gate dùng chung luật của API (shared `gateReadiness`), kèm lý do dễ đọc. */
export function gateView(
  gate: GateLike,
  phaseStatus: PhaseLike['status'],
  projectStatus: 'active' | 'paused' | 'done',
): { ready: boolean; reasons: string[] } {
  const r = gateReadiness({
    gateStatus: gate.status,
    phaseStatus,
    projectStatus,
    checklist: gate.checklist,
  });
  const byKey = new Map(gate.checklist.map((i) => [i.key, i.item]));
  const reasons = r.blockers.map((b) => {
    if (b === 'gate_not_open') return 'Gate đã được quyết định';
    if (b === 'project_not_active') return 'Dự án đang tạm dừng';
    if (b === 'phase_not_awaiting_gate') return 'Phase còn task chưa xong';
    const key = b.replace(/^checklist:/, '');
    return `Chưa tick: ${byKey.get(key) ?? key}`;
  });
  return { ready: r.ready, reasons };
}

/** Task có thể yêu cầu làm lại ở gate: đã xong (approved/rejected) và thuộc phase của gate. */
export function reworkCandidates<T extends { phase: string; status: string }>(
  tasks: readonly T[],
  phase: string,
): T[] {
  return tasks.filter(
    (t) => t.phase === phase && (t.status === 'approved' || t.status === 'rejected'),
  );
}

/** Lý do chưa gửi được yêu cầu làm lại (luật API: gate open, ≥1 task, feedback bắt buộc). */
export function reworkBlockers(v: {
  gateStatus: string;
  selected: number;
  feedback: string;
}): string[] {
  if (v.gateStatus !== 'open') return ['Gate đã được quyết định'];
  const out: string[] = [];
  if (v.selected === 0) out.push('Chọn ít nhất 1 task cần làm lại');
  if (v.feedback.trim() === '') out.push('Nhập nhận xét để agent biết cần sửa gì');
  return out;
}

/** Nhóm artifact theo thư mục (đầu vào đã sắp theo đường dẫn). */
export function artifactTree<T extends { path: string }>(
  list: readonly T[],
): { dir: string; items: (T & { name: string })[] }[] {
  const groups: { dir: string; items: (T & { name: string })[] }[] = [];
  for (const a of list) {
    const i = a.path.lastIndexOf('/');
    const dir = i > 0 ? a.path.slice(0, i) : '/';
    const name = i >= 0 ? a.path.slice(i + 1) : a.path;
    let g = groups.find((x) => x.dir === dir);
    if (!g) {
      g = { dir, items: [] };
      groups.push(g);
    }
    g.items.push({ ...a, name });
  }
  return groups;
}
