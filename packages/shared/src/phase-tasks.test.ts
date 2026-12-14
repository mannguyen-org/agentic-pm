import { describe, expect, it } from 'vitest';
import { buildPhaseTasks, buildReworkTask, PHASE_CODES, PHASE_TEMPLATES } from './index.js';

describe('buildPhaseTasks: task mặc định theo phase template (API-05, design 4.1)', () => {
  it('P0 sinh đúng một task analyst/req-clarify', () => {
    const tasks = buildPhaseTasks('P0');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      key: 'analyst:req-clarify',
      agentRole: 'analyst',
      skill: 'req-clarify',
      dependsOnKeys: [],
    });
    expect(tasks[0]?.title).toMatch(/\S/);
    expect(tasks[0]?.inputRefs.length).toBeGreaterThan(0);
  });

  it('DoD: P1 sinh đúng task ba/kickoff-docs, đầu vào là Requirement Baseline', () => {
    const [t, ...rest] = buildPhaseTasks('P1');
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ agentRole: 'ba', skill: 'kickoff-docs' });
    expect(t?.inputRefs.join(' ')).toMatch(/Requirement Baseline/);
  });

  it('mỗi phase sinh đúng các bước của template, theo thứ tự', () => {
    for (const p of PHASE_TEMPLATES) {
      expect(buildPhaseTasks(p.code).map((t) => `${t.agentRole}:${t.skill}`)).toEqual(
        p.steps.map((s) => `${s.role}:${s.skill}`),
      );
    }
  });

  it('phụ thuộc trong phase: designer + security chờ architect (P2), reviewer chờ developer (P3)', () => {
    const p2 = Object.fromEntries(buildPhaseTasks('P2').map((t) => [t.key, t.dependsOnKeys]));
    expect(p2).toEqual({
      'architect:system-design': [],
      'designer:ui-design': [],
      'security:threat-model': ['architect:system-design'],
    });
    const p3 = Object.fromEntries(buildPhaseTasks('P3').map((t) => [t.key, t.dependsOnKeys]));
    expect(p3['reviewer:code-review']).toEqual(['developer:tdd-implement']);
  });

  it('key là duy nhất trong phase và mọi phụ thuộc trỏ tới bước đứng trước', () => {
    for (const code of PHASE_CODES) {
      const tasks = buildPhaseTasks(code);
      const keys = tasks.map((t) => t.key);
      expect(new Set(keys).size).toBe(keys.length);
      tasks.forEach((t, i) => {
        for (const d of t.dependsOnKeys) expect(keys.slice(0, i)).toContain(d);
      });
    }
  });

  it('mỗi lần gọi trả mảng mới (không dùng chung)', () => {
    const a = buildPhaseTasks('P0');
    a[0]?.inputRefs.push('x');
    expect(buildPhaseTasks('P0')[0]?.inputRefs).not.toContain('x');
  });
});

describe('buildReworkTask: request changes ở gate (lựa chọn 3a)', () => {
  it('giữ role/skill, tiêu đề nêu gate, mô tả chứa feedback, đầu vào trỏ task gốc', () => {
    const t = buildReworkTask(
      {
        id: 'task-1',
        title: 'Phân tích yêu cầu',
        agentRole: 'analyst',
        skill: 'req-clarify',
        inputRefs: ['a'],
      },
      'G1',
      'Thiếu NFR bảo mật',
    );
    expect(t).toMatchObject({ agentRole: 'analyst', skill: 'req-clarify' });
    expect(t.title).toMatch(/G1/);
    expect(t.title).toMatch(/Phân tích yêu cầu/);
    expect(t.description).toMatch(/Thiếu NFR bảo mật/);
    expect(t.inputRefs).toEqual(['a', 'task:task-1']);
  });

  it('tiêu đề dài bị cắt về tối đa 300 ký tự', () => {
    const t = buildReworkTask(
      { id: 'x', title: 'a'.repeat(300), agentRole: 'ba', skill: 'kickoff-docs', inputRefs: [] },
      'G2',
      'fb',
    );
    expect(t.title.length).toBeLessThanOrEqual(300);
  });
});
