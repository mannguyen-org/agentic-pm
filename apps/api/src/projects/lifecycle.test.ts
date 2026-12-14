import { GATE_CHECKLISTS, GATE_CODES, PHASE_CODES } from '@agentic-pm/shared';
import { describe, expect, it } from 'vitest';
import { buildProjectLifecycle } from './lifecycle.js';

describe('buildProjectLifecycle: dự án mới có 8 phase, 7 gate (design mục 4)', () => {
  const now = new Date('2026-12-15T02:00:00Z');
  const plan = buildProjectLifecycle(now);

  it('8 phase P0–P7 đúng thứ tự', () => {
    expect(plan.map((p) => p.code)).toEqual([...PHASE_CODES]);
  });

  it('P0 active (bắt đầu ngay), các phase sau pending', () => {
    expect(plan[0]).toMatchObject({ code: 'P0', status: 'active', startedAt: now });
    for (const p of plan.slice(1)) expect(p).toMatchObject({ status: 'pending', startedAt: null });
  });

  it('7 gate G1–G7 gắn vào P0–P6, P7 không có gate', () => {
    expect(plan.map((p) => p.gate?.code ?? null)).toEqual([...GATE_CODES, null]);
  });

  it('checklist của gate lấy từ GATE_CHECKLISTS, chưa tick mục nào', () => {
    for (const p of plan) {
      if (!p.gate) continue;
      const expected = GATE_CHECKLISTS[p.gate.code].items.map((item) => ({ item, checked: false }));
      expect(p.gate.checklist).toEqual(expected);
    }
  });

  it('mỗi lần gọi trả object mới (không dùng chung checklist)', () => {
    const again = buildProjectLifecycle(now);
    const first = again[0]?.gate?.checklist[0];
    if (first) first.checked = true;
    expect(plan[0]?.gate?.checklist[0]?.checked).toBe(false);
  });
});
