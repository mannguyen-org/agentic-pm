import { describe, expect, it } from 'vitest';
import {
  AGENT_PROFILE_DEFAULTS,
  AGENT_ROLES,
  GATE_CHECKLISTS,
  GATE_CODES,
  PHASE_CODES,
  PHASE_TEMPLATES,
  gateOfPhase,
  phaseOfGate,
} from './lifecycle.js';

describe('lifecycle: phase và gate (design mục 4)', () => {
  it('có 8 phase P0…P7 và 7 gate G1…G7, theo thứ tự', () => {
    expect(PHASE_CODES).toEqual(['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']);
    expect(GATE_CODES).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
    expect(PHASE_TEMPLATES.map((p) => p.code)).toEqual([...PHASE_CODES]);
  });

  it('P0…P6 kết thúc bằng G1…G7, P7 (vận hành) không có gate', () => {
    expect(PHASE_TEMPLATES.map((p) => p.gate)).toEqual([...GATE_CODES, null]);
    expect(gateOfPhase('P0')).toBe('G1');
    expect(gateOfPhase('P6')).toBe('G7');
    expect(gateOfPhase('P7')).toBeNull();
    expect(phaseOfGate('G4')).toBe('P3');
  });

  it('agent và skill của từng phase khớp design 4.1', () => {
    const steps = Object.fromEntries(
      PHASE_TEMPLATES.map((p) => [p.code, p.steps.map((s) => `${s.role}:${s.skill}`)]),
    );
    expect(steps).toEqual({
      P0: ['analyst:req-clarify'],
      P1: ['ba:kickoff-docs'],
      P2: ['architect:system-design', 'designer:ui-design', 'security:threat-model'],
      P3: ['developer:tdd-implement', 'reviewer:code-review'],
      P4: ['tester:test-automation', 'tester:perf-test'],
      P5: ['security:security-review', 'sre:ops-readiness'],
      P6: ['release:release'],
      P7: ['sre:ops-monitor', 'reporter:ops-monitor'],
    });
  });

  it('mỗi gate có checklist không rỗng (design 4.2)', () => {
    for (const g of GATE_CODES) {
      expect(GATE_CHECKLISTS[g].items.length).toBeGreaterThan(0);
    }
    expect(GATE_CHECKLISTS.G1.items.map((i) => i.label)).toContain('Không còn câu hỏi blocking');
    expect(GATE_CHECKLISTS.G4.items.map((i) => i.label)).toContain('Coverage ≥ 80% ở code mới');
  });
});

describe('agent profile mặc định (design 1.3)', () => {
  it('có đúng 11 vai trò agent, mỗi vai trò một profile', () => {
    expect(AGENT_ROLES).toHaveLength(11);
    expect(AGENT_PROFILE_DEFAULTS.map((a) => a.role).sort()).toEqual([...AGENT_ROLES].sort());
  });

  it('mọi vai trò dùng trong phase đều có profile', () => {
    const used = new Set(PHASE_TEMPLATES.flatMap((p) => p.steps.map((s) => s.role)));
    for (const role of used) expect(AGENT_ROLES).toContain(role);
  });

  it('chỉ agent cần chạy lệnh mới có Bash; Analyst/BA/Architect không có', () => {
    const tools = (role: string) =>
      AGENT_PROFILE_DEFAULTS.find((a) => a.role === role)?.allowedTools ?? [];
    expect(tools('developer')).toContain('Bash');
    for (const r of ['analyst', 'ba', 'architect', 'designer']) {
      expect(tools(r)).not.toContain('Bash');
    }
  });

  it('maxTurns và ngân sách token là số dương', () => {
    for (const a of AGENT_PROFILE_DEFAULTS) {
      expect(a.maxTurns).toBeGreaterThan(0);
      expect(a.budgetTokens).toBeGreaterThan(0);
      expect(a.model).toMatch(/^claude-/);
    }
  });
});
