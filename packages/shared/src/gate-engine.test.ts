import { describe, expect, it } from 'vitest';
import {
  buildGateChecklist,
  decideGateAction,
  evaluateGate,
  GATE_CHECKLISTS,
  GATE_CODES,
  gateReadiness,
  isPhaseComplete,
  setManualItem,
  type GateChecklistEntry,
  type ReadinessInput,
} from './index.js';

const tickAll = (c: GateChecklistEntry[]) => c.map((i) => ({ ...i, checked: true }));

describe('checklist gate có key và cờ auto (design 4.2)', () => {
  it('mỗi gate: key duy nhất, nhãn khớp design', () => {
    for (const g of GATE_CODES) {
      const keys = GATE_CHECKLISTS[g].items.map((i) => i.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(GATE_CHECKLISTS.G1.items[0]).toEqual({
      key: 'no_blocking_questions',
      label: 'Không còn câu hỏi blocking',
      auto: true,
    });
  });

  it('các mục đo được là auto, còn lại PM tick tay', () => {
    const auto = Object.fromEntries(
      GATE_CODES.map((g) => [g, GATE_CHECKLISTS[g].items.filter((i) => i.auto).map((i) => i.key)]),
    );
    expect(auto).toEqual({
      G1: ['no_blocking_questions'],
      G2: ['stories_gherkin'],
      G3: ['mock_covers_stories'],
      G4: ['ci_green', 'coverage_80', 'no_review_blockers', 'preview_running'],
      G5: ['e2e_pass', 'no_critical_high_bugs'],
      G6: ['no_critical_high_vulns'],
      G7: ['smoke_pass'],
    });
  });

  it('buildGateChecklist: chưa tick mục nào, mỗi lần một mảng mới', () => {
    const c = buildGateChecklist('G1');
    expect(c[0]).toEqual({
      key: 'no_blocking_questions',
      item: 'Không còn câu hỏi blocking',
      checked: false,
      auto: true,
    });
    expect(c.every((i) => !i.checked)).toBe(true);
    expect(buildGateChecklist('G1')).not.toBe(c);
  });
});

describe('evaluateGate: tự tick mục đo được', () => {
  it('G1: không còn câu hỏi blocking → tick; còn → bỏ tick', () => {
    const c = buildGateChecklist('G1');
    expect(evaluateGate(c, { openBlockingQuestions: 0 })[0]?.checked).toBe(true);
    const ticked = evaluateGate(c, { openBlockingQuestions: 0 });
    expect(evaluateGate(ticked, { openBlockingQuestions: 2 })[0]?.checked).toBe(false);
  });

  it('G4: CI xanh, coverage ≥ 80, 0 blocker review, preview chạy', () => {
    const c = buildGateChecklist('G4');
    const checked = (m: Parameters<typeof evaluateGate>[1]) =>
      Object.fromEntries(evaluateGate(c, m).map((i) => [i.key, i.checked]));
    expect(checked({})).toEqual({
      ci_green: false,
      coverage_80: false,
      no_review_blockers: false,
      preview_running: false,
    });
    expect(
      checked({ ciPassed: true, coverage: 80, reviewBlockers: 0, previewHealthy: true }),
    ).toEqual({
      ci_green: true,
      coverage_80: true,
      no_review_blockers: true,
      preview_running: true,
    });
    expect(
      checked({ ciPassed: false, coverage: 79.9, reviewBlockers: 1, previewHealthy: false }),
    ).toEqual({
      ci_green: false,
      coverage_80: false,
      no_review_blockers: false,
      preview_running: false,
    });
  });

  it('G5, G6, G7: e2e 100%, 0 bug/lỗ hổng Critical/High, smoke pass', () => {
    const tick = (g: 'G5' | 'G6' | 'G7', m: Parameters<typeof evaluateGate>[1]) =>
      evaluateGate(buildGateChecklist(g), m)
        .filter((i) => i.auto)
        .map((i) => i.checked);
    expect(tick('G5', { e2ePassRate: 100, openCriticalHighBugs: 0 })).toEqual([true, true]);
    expect(tick('G5', { e2ePassRate: 99.5, openCriticalHighBugs: 1 })).toEqual([false, false]);
    expect(tick('G6', { openCriticalHighVulns: 0 })).toEqual([true]);
    expect(tick('G6', { openCriticalHighVulns: 3 })).toEqual([false]);
    expect(tick('G7', { smokePassed: true })).toEqual([true]);
  });

  it('G2 (SKL-03): có story và mọi story đủ Given/When/Then → tick', () => {
    const tick = (m: Parameters<typeof evaluateGate>[1]) =>
      evaluateGate(buildGateChecklist('G2'), m).find((i) => i.key === 'stories_gherkin')?.checked;
    expect(tick({})).toBe(false);
    expect(tick({ storiesTotal: 0, storiesWithoutAc: 0 })).toBe(false);
    expect(tick({ storiesTotal: 5, storiesWithoutAc: 1 })).toBe(false);
    expect(tick({ storiesTotal: 5, storiesWithoutAc: 0 })).toBe(true);
  });

  it('G3 (SKL-06): có story bắt buộc và mọi story có màn hình mock → tick', () => {
    const tick = (m: Parameters<typeof evaluateGate>[1]) =>
      evaluateGate(buildGateChecklist('G3'), m).find((i) => i.key === 'mock_covers_stories')
        ?.checked;
    expect(tick({})).toBe(false);
    expect(tick({ mockStoriesRequired: 0, mockStoriesUncovered: 0 })).toBe(false);
    expect(tick({ mockStoriesRequired: 4, mockStoriesUncovered: 1 })).toBe(false);
    expect(tick({ mockStoriesRequired: 4, mockStoriesUncovered: 0 })).toBe(true);
  });

  it('không đụng mục tick tay', () => {
    const c = buildGateChecklist('G1').map((i) => (i.auto ? i : { ...i, checked: true }));
    const out = evaluateGate(c, {});
    expect(out.filter((i) => !i.auto).every((i) => i.checked)).toBe(true);
  });
});

describe('setManualItem: PM tick tay', () => {
  it('tick / bỏ tick mục thường', () => {
    const r = setManualItem(buildGateChecklist('G1'), 'scope_clear', true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.checklist.find((i) => i.key === 'scope_clear')?.checked).toBe(true);
  });
  it('mục auto → từ chối; key lạ → từ chối', () => {
    expect(setManualItem(buildGateChecklist('G1'), 'no_blocking_questions', true)).toMatchObject({
      ok: false,
      code: 'auto_item',
    });
    expect(setManualItem(buildGateChecklist('G1'), 'nope', true)).toMatchObject({
      ok: false,
      code: 'unknown_item',
    });
  });
});

describe('isPhaseComplete: mọi task đã approved hoặc rejected', () => {
  it.each([
    [[], false],
    [['approved'], true],
    [['approved', 'rejected'], true],
    [['approved', 'running'], false],
    [['changes_requested'], false],
  ] as const)('%j → %s', (states, expected) => {
    expect(isPhaseComplete(states)).toBe(expected);
  });
});

describe('gateReadiness: điều kiện approve gate', () => {
  const READY: ReadinessInput = {
    gateStatus: 'open',
    phaseStatus: 'awaiting_gate',
    projectStatus: 'active',
    checklist: tickAll(buildGateChecklist('G1')),
  };

  it('đủ điều kiện → ready, không blocker', () => {
    expect(gateReadiness(READY)).toEqual({ ready: true, blockers: [] });
  });

  it('liệt kê đủ lý do chưa approve được', () => {
    const r = gateReadiness({
      gateStatus: 'open',
      phaseStatus: 'active',
      projectStatus: 'paused',
      checklist: buildGateChecklist('G1').map((i) =>
        i.key === 'scope_clear' ? { ...i, checked: true } : i,
      ),
    });
    expect(r.ready).toBe(false);
    expect(r.blockers).toEqual([
      'project_not_active',
      'phase_not_awaiting_gate',
      'checklist:no_blocking_questions',
      'checklist:nfr_defined',
      'checklist:acceptance_criteria',
    ]);
  });

  it('gate không còn open → gate_not_open', () => {
    expect(gateReadiness({ ...READY, gateStatus: 'approved' }).blockers).toEqual(['gate_not_open']);
  });
});

describe('decideGateAction: approve / request_changes / reject / reopen', () => {
  it('open: approve → approved, request_changes giữ open, reject → rejected', () => {
    expect(decideGateAction('open', 'approve')).toEqual({ ok: true, to: 'approved' });
    expect(decideGateAction('open', 'request_changes')).toEqual({ ok: true, to: 'open' });
    expect(decideGateAction('open', 'reject')).toEqual({ ok: true, to: 'rejected' });
    expect(decideGateAction('open', 'reopen').ok).toBe(false);
  });
  it('rejected chỉ reopen được (4a); approved là cuối', () => {
    expect(decideGateAction('rejected', 'reopen')).toEqual({ ok: true, to: 'open' });
    expect(decideGateAction('rejected', 'approve').ok).toBe(false);
    for (const a of ['approve', 'request_changes', 'reject', 'reopen'] as const) {
      const r = decideGateAction('approved', a);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/approved/);
    }
  });
});
