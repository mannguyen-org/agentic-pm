import {
  buildGateChecklist,
  PHASE_TEMPLATES,
  type GateChecklistEntry,
  type GateCode,
  type PhaseCode,
} from '@agentic-pm/shared';

export type ChecklistItem = GateChecklistEntry;

export interface PhasePlan {
  code: PhaseCode;
  status: 'active' | 'pending';
  startedAt: Date | null;
  gate: { code: GateCode; checklist: ChecklistItem[] } | null;
}

/**
 * Vòng đời của dự án mới (design mục 4): 8 phase P0–P7, P0 bắt đầu ngay;
 * 7 gate G1–G7 gắn vào P0–P6, checklist lấy từ GATE_CHECKLISTS (key, auto), chưa tick.
 */
export function buildProjectLifecycle(now: Date): PhasePlan[] {
  return PHASE_TEMPLATES.map((t, i) => ({
    code: t.code,
    status: i === 0 ? 'active' : 'pending',
    startedAt: i === 0 ? now : null,
    gate: t.gate
      ? {
          code: t.gate,
          checklist: buildGateChecklist(t.gate),
        }
      : null,
  }));
}
