/**
 * Gate engine (API-05): checklist có mục tự tick theo số liệu đo được,
 * điều kiện approve gate, hành động của PM ở gate. Hàm thuần.
 */
import { GATE_CHECKLISTS, type GateCode } from './lifecycle.js';
import type { TaskState } from './task-state.js';
import type { PhaseState } from './task-machine.js';

/** Một mục checklist lưu trong gate.checklist. */
export interface GateChecklistEntry {
  key: string;
  item: string;
  checked: boolean;
  auto: boolean;
}

/** Số liệu đo được, gửi qua POST /gates/:id/metrics (hoặc API tự tính). */
export interface GateMetrics {
  openBlockingQuestions?: number;
  ciPassed?: boolean;
  coverage?: number;
  reviewBlockers?: number;
  previewHealthy?: boolean;
  e2ePassRate?: number;
  openCriticalHighBugs?: number;
  openCriticalHighVulns?: number;
  smokePassed?: boolean;
  /** SKL-03: số story (.feature) và số story thiếu Given/When/Then. */
  storiesTotal?: number;
  storiesWithoutAc?: number;
  /** SKL-06: số story @must/@should và số story chưa có màn hình mock (hoặc ảnh chụp lỗi). */
  mockStoriesRequired?: number;
  mockStoriesUncovered?: number;
}

type Rule = (m: GateMetrics) => boolean;

/** Luật tự tick cho các mục auto. */
export const GATE_AUTO_RULES: Readonly<Record<string, Rule>> = {
  no_blocking_questions: (m) => m.openBlockingQuestions === 0,
  ci_green: (m) => m.ciPassed === true,
  coverage_80: (m) => m.coverage !== undefined && m.coverage >= 80,
  no_review_blockers: (m) => m.reviewBlockers === 0,
  preview_running: (m) => m.previewHealthy === true,
  e2e_pass: (m) => m.e2ePassRate === 100,
  no_critical_high_bugs: (m) => m.openCriticalHighBugs === 0,
  no_critical_high_vulns: (m) => m.openCriticalHighVulns === 0,
  smoke_pass: (m) => m.smokePassed === true,
  stories_gherkin: (m) => (m.storiesTotal ?? 0) > 0 && m.storiesWithoutAc === 0,
  mock_covers_stories: (m) => (m.mockStoriesRequired ?? 0) > 0 && m.mockStoriesUncovered === 0,
};

export function buildGateChecklist(gate: GateCode): GateChecklistEntry[] {
  return GATE_CHECKLISTS[gate].items.map((i) => ({
    key: i.key,
    item: i.label,
    checked: false,
    auto: i.auto,
  }));
}

/** Tick lại các mục auto theo số liệu; mục tick tay giữ nguyên. */
export function evaluateGate(
  checklist: readonly GateChecklistEntry[],
  metrics: GateMetrics,
): GateChecklistEntry[] {
  return checklist.map((i) => {
    const rule = GATE_AUTO_RULES[i.key];
    return i.auto && rule ? { ...i, checked: rule(metrics) } : { ...i };
  });
}

export type ManualItemResult =
  | { ok: true; checklist: GateChecklistEntry[] }
  | { ok: false; code: 'unknown_item' | 'auto_item'; reason: string };

export function setManualItem(
  checklist: readonly GateChecklistEntry[],
  key: string,
  checked: boolean,
): ManualItemResult {
  const item = checklist.find((i) => i.key === key);
  if (!item) return { ok: false, code: 'unknown_item', reason: `Không có mục ${key}` };
  if (item.auto) {
    return { ok: false, code: 'auto_item', reason: `Mục ${key} tự tick theo số liệu đo được` };
  }
  return {
    ok: true,
    checklist: checklist.map((i) => (i.key === key ? { ...i, checked } : { ...i })),
  };
}

/** Phase xong khi có task và mọi task đã approved hoặc rejected. */
export function isPhaseComplete(states: readonly TaskState[]): boolean {
  return states.length > 0 && states.every((s) => s === 'approved' || s === 'rejected');
}

export type GateStatus = 'open' | 'approved' | 'rejected';

export interface ReadinessInput {
  gateStatus: GateStatus;
  phaseStatus: PhaseState;
  projectStatus: 'active' | 'paused' | 'done';
  /** Checklist đã evaluate theo số liệu mới nhất. */
  checklist: readonly GateChecklistEntry[];
}

/** Lý do chưa approve được (rỗng = sẵn sàng). */
export function gateReadiness(input: ReadinessInput): { ready: boolean; blockers: string[] } {
  if (input.gateStatus !== 'open') return { ready: false, blockers: ['gate_not_open'] };
  const blockers = [
    ...(input.projectStatus === 'active' ? [] : ['project_not_active']),
    ...(input.phaseStatus === 'awaiting_gate' ? [] : ['phase_not_awaiting_gate']),
    ...input.checklist.filter((i) => !i.checked).map((i) => `checklist:${i.key}`),
  ];
  return { ready: blockers.length === 0, blockers };
}

export type GateAction = 'approve' | 'request_changes' | 'reject' | 'reopen';

const GATE_ACTIONS: Readonly<Record<GateAction, { from: GateStatus; to: GateStatus }>> = {
  approve: { from: 'open', to: 'approved' },
  request_changes: { from: 'open', to: 'open' },
  reject: { from: 'open', to: 'rejected' },
  reopen: { from: 'rejected', to: 'open' },
};

export function decideGateAction(
  status: GateStatus,
  action: GateAction,
): { ok: true; to: GateStatus } | { ok: false; reason: string } {
  const rule = GATE_ACTIONS[action];
  if (rule.from !== status) {
    return { ok: false, reason: `Không thể "${action}" khi gate đang ở trạng thái ${status}` };
  }
  return { ok: true, to: rule.to };
}
