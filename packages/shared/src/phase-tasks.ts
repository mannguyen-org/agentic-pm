/** Sinh task mặc định cho phase từ PHASE_TEMPLATES (API-05). */
import { PHASE_TEMPLATES, type AgentRole, type GateCode, type PhaseCode } from './lifecycle.js';

export interface PhaseTaskSpec {
  /** `role:skill`, duy nhất trong phase; dùng để nối phụ thuộc. */
  key: string;
  title: string;
  agentRole: AgentRole;
  skill: string;
  inputRefs: string[];
  dependsOnKeys: string[];
}

export function buildPhaseTasks(phase: PhaseCode): PhaseTaskSpec[] {
  return PHASE_TEMPLATES.filter((p) => p.code === phase)
    .flatMap((p) => p.steps)
    .map((s) => ({
      key: `${s.role}:${s.skill}`,
      title: s.title,
      agentRole: s.role,
      skill: s.skill,
      inputRefs: [...s.inputs],
      dependsOnKeys: [...(s.after ?? [])],
    }));
}

export interface ReworkSource {
  id: string;
  title: string;
  agentRole: AgentRole;
  skill: string;
  inputRefs: readonly string[];
}

const MAX_TITLE = 300;

/** Task làm lại khi PM request changes ở gate (lựa chọn 3a): task gốc giữ nguyên. */
export function buildReworkTask(source: ReworkSource, gate: GateCode, feedback: string) {
  return {
    title: `[${gate}] Làm lại: ${source.title}`.slice(0, MAX_TITLE),
    description: `PM yêu cầu sửa ở gate ${gate}:\n\n${feedback}`,
    agentRole: source.agentRole,
    skill: source.skill,
    inputRefs: [...source.inputRefs, `task:${source.id}`],
  };
}
