import { describe, expect, it } from 'vitest';
import {
  allowedEvents,
  decideTransition,
  findDependencyCycle,
  MAX_RETRIES,
  TASK_EVENTS,
  TASK_STATES,
  type GuardContext,
  type TaskActorRole,
  type TaskEvent,
  type TaskState,
} from './index.js';

/** Ngữ cảnh "mọi guard đều qua". */
const OK: GuardContext = {
  attempt: 1,
  lastFailure: 'failed',
  dependencies: ['approved'],
  phaseStatus: 'active',
  budget: { limit: 1000, used: 10 },
};

/** Bảng chuẩn theo docs/design/diagrams/d4_state.mmd (API-04). */
const EXPECTED: Record<TaskEvent, { from: TaskState; to: TaskState; roles: TaskActorRole[] }> = {
  queue: { from: 'draft', to: 'queued', roles: ['pm', 'scheduler'] },
  start: { from: 'queued', to: 'running', roles: ['runner'] },
  complete: { from: 'running', to: 'awaiting_review', roles: ['runner'] },
  fail: { from: 'running', to: 'failed', roles: ['runner', 'scheduler'] },
  retry: { from: 'failed', to: 'queued', roles: ['pm', 'scheduler'] },
  block: { from: 'failed', to: 'blocked', roles: ['scheduler'] },
  unblock: { from: 'blocked', to: 'queued', roles: ['pm'] },
  approve: { from: 'awaiting_review', to: 'approved', roles: ['pm'] },
  request_changes: { from: 'awaiting_review', to: 'changes_requested', roles: ['pm'] },
  reject: { from: 'awaiting_review', to: 'rejected', roles: ['pm'] },
  requeue: { from: 'changes_requested', to: 'queued', roles: ['pm', 'scheduler'] },
};
const ROLES: TaskActorRole[] = ['pm', 'scheduler', 'runner'];

/** Ngữ cảnh để guard riêng của retry/block qua. */
const ctxFor = (event: TaskEvent): GuardContext =>
  event === 'block' ? { ...OK, attempt: MAX_RETRIES + 1 } : OK;

describe('decideTransition: toàn bộ 9 trạng thái × 11 sự kiện (DoD API-04)', () => {
  it('có đủ 11 sự kiện', () => {
    expect([...TASK_EVENTS].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  for (const state of TASK_STATES) {
    for (const event of TASK_EVENTS) {
      const rule = EXPECTED[event];
      if (rule.from === state) {
        it(`${state} + ${event} → ${rule.to}`, () => {
          const role = rule.roles[0] as TaskActorRole;
          expect(decideTransition(state, event, role, ctxFor(event))).toMatchObject({
            ok: true,
            to: rule.to,
          });
        });
      } else {
        it(`${state} + ${event} → từ chối (invalid_transition)`, () => {
          for (const role of ROLES) {
            expect(decideTransition(state, event, role, ctxFor(event))).toMatchObject({
              ok: false,
              code: 'invalid_transition',
            });
          }
        });
      }
    }
  }

  it('approved và rejected là trạng thái cuối: không sự kiện nào hợp lệ', () => {
    for (const role of ROLES) {
      expect(allowedEvents('approved', role, OK)).toEqual([]);
      expect(allowedEvents('rejected', role, OK)).toEqual([]);
    }
  });
});

describe('quyền theo role', () => {
  for (const event of TASK_EVENTS) {
    const rule = EXPECTED[event];
    for (const role of ROLES.filter((r) => !rule.roles.includes(r))) {
      it(`${role} không được ${event} → forbidden`, () => {
        expect(decideTransition(rule.from, event, role, ctxFor(event))).toMatchObject({
          ok: false,
          code: 'forbidden',
        });
      });
    }
  }
});

describe('guard đưa vào hàng đợi (queue, retry, unblock, requeue)', () => {
  const queueing: Array<[TaskState, TaskEvent]> = [
    ['draft', 'queue'],
    ['failed', 'retry'],
    ['blocked', 'unblock'],
    ['changes_requested', 'requeue'],
  ];

  for (const [from, event] of queueing) {
    it(`${event}: task phụ thuộc chưa approved → từ chối`, () => {
      const r = decideTransition(from, event, 'pm', {
        ...OK,
        dependencies: ['approved', 'running'],
      });
      expect(r).toMatchObject({ ok: false, code: 'guard_failed', guard: 'dependencies_approved' });
    });

    it(`${event}: phase chưa active (khoá phase) → từ chối`, () => {
      for (const phaseStatus of ['pending', 'awaiting_gate', 'approved'] as const) {
        expect(decideTransition(from, event, 'pm', { ...OK, phaseStatus })).toMatchObject({
          ok: false,
          guard: 'phase_active',
        });
      }
    });

    it(`${event}: hết ngân sách dự án → từ chối; null = không giới hạn`, () => {
      expect(
        decideTransition(from, event, 'pm', { ...OK, budget: { limit: 100, used: 100 } }),
      ).toMatchObject({ ok: false, guard: 'budget_available' });
      expect(
        decideTransition(from, event, 'pm', { ...OK, budget: { limit: null, used: 10 ** 9 } }),
      ).toMatchObject({ ok: true });
    });
  }

  it('không có task phụ thuộc → qua', () => {
    expect(decideTransition('draft', 'queue', 'pm', { ...OK, dependencies: [] })).toMatchObject({
      ok: true,
    });
  });
});

describe('retry tối đa 2 lần (design 5.1), block khi hết lượt hoặc hết budget', () => {
  it(`retry khi attempt ≤ ${MAX_RETRIES} (lần chạy 1, 2); lần 3 hết lượt`, () => {
    expect(decideTransition('failed', 'retry', 'scheduler', { ...OK, attempt: 1 }).ok).toBe(true);
    expect(decideTransition('failed', 'retry', 'scheduler', { ...OK, attempt: 2 }).ok).toBe(true);
    expect(decideTransition('failed', 'retry', 'scheduler', { ...OK, attempt: 3 })).toMatchObject({
      ok: false,
      guard: 'retries_left',
    });
  });

  it('lỗi do hết budget thì không retry, chỉ block', () => {
    const ctx: GuardContext = { ...OK, attempt: 1, lastFailure: 'budget_exceeded' };
    expect(decideTransition('failed', 'retry', 'scheduler', ctx)).toMatchObject({
      ok: false,
      guard: 'retries_left',
    });
    expect(decideTransition('failed', 'block', 'scheduler', ctx).ok).toBe(true);
  });

  it('PM huỷ run (cancelled, RUN-03) thì không retry tự động, chỉ block', () => {
    const ctx: GuardContext = { ...OK, attempt: 1, lastFailure: 'cancelled' };
    expect(decideTransition('failed', 'retry', 'scheduler', ctx)).toMatchObject({
      ok: false,
      guard: 'retries_left',
    });
    expect(decideTransition('failed', 'block', 'scheduler', ctx).ok).toBe(true);
  });

  it('block khi còn lượt retry và không phải lỗi budget → từ chối', () => {
    expect(decideTransition('failed', 'block', 'scheduler', { ...OK, attempt: 2 })).toMatchObject({
      ok: false,
      guard: 'retries_exhausted',
    });
  });
});

describe('hiệu ứng lên attempt và domain event', () => {
  it('start tăng attempt; unblock/requeue đặt lại 0 (lựa chọn 3a); còn lại giữ nguyên', () => {
    expect(decideTransition('queued', 'start', 'runner', OK)).toMatchObject({
      attempt: 'increment',
    });
    expect(decideTransition('blocked', 'unblock', 'pm', OK)).toMatchObject({ attempt: 'reset' });
    expect(decideTransition('changes_requested', 'requeue', 'pm', OK)).toMatchObject({
      attempt: 'reset',
    });
    expect(decideTransition('draft', 'queue', 'pm', OK)).toMatchObject({ attempt: 'keep' });
    expect(decideTransition('failed', 'retry', 'pm', OK)).toMatchObject({ attempt: 'keep' });
  });

  it.each([
    ['draft', 'queue', 'pm', 'task.queued'],
    ['queued', 'start', 'runner', 'run.started'],
    ['running', 'complete', 'runner', 'run.completed'],
    ['running', 'fail', 'runner', 'run.failed'],
    ['failed', 'retry', 'scheduler', 'task.queued'],
    ['blocked', 'unblock', 'pm', 'task.queued'],
    ['awaiting_review', 'approve', 'pm', 'task.approved'],
    ['awaiting_review', 'request_changes', 'pm', 'task.changes_requested'],
    ['awaiting_review', 'reject', 'pm', 'task.rejected'],
    ['changes_requested', 'requeue', 'scheduler', 'task.queued'],
  ] as const)('%s + %s (%s) → %s', (from, event, role, domainEvent) => {
    expect(decideTransition(from, event, role, OK)).toMatchObject({ ok: true, domainEvent });
  });

  it('failed + block → task.blocked', () => {
    expect(decideTransition('failed', 'block', 'scheduler', { ...OK, attempt: 3 })).toMatchObject({
      domainEvent: 'task.blocked',
    });
  });

  it('lý do từ chối là câu tiếng Việt', () => {
    const r = decideTransition('approved', 'queue', 'pm', OK);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/approved/);
  });
});

describe('allowedEvents: nút Console được bật', () => {
  it('awaiting_review với PM → approve, request_changes, reject', () => {
    expect(allowedEvents('awaiting_review', 'pm', OK)).toEqual([
      'approve',
      'request_changes',
      'reject',
    ]);
  });
  it('awaiting_review với runner → không có', () => {
    expect(allowedEvents('awaiting_review', 'runner', OK)).toEqual([]);
  });
  it('draft khi phase bị khoá → không queue được', () => {
    expect(allowedEvents('draft', 'pm', { ...OK, phaseStatus: 'pending' })).toEqual([]);
  });
  it('failed với scheduler: còn lượt → retry; hết lượt → block', () => {
    expect(allowedEvents('failed', 'scheduler', OK)).toEqual(['retry']);
    expect(allowedEvents('failed', 'scheduler', { ...OK, attempt: 3 })).toEqual(['block']);
  });
});

describe('findDependencyCycle', () => {
  it('không có vòng → null', () => {
    expect(
      findDependencyCycle([
        ['b', 'a'],
        ['c', 'b'],
        ['c', 'a'],
      ]),
    ).toBeNull();
    expect(findDependencyCycle([])).toBeNull();
  });

  it('vòng trực tiếp và gián tiếp → trả đường đi của vòng', () => {
    expect(
      findDependencyCycle([
        ['a', 'b'],
        ['b', 'a'],
      ]),
    ).toEqual(['a', 'b', 'a']);
    const cyc = findDependencyCycle([
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a'],
      ['d', 'a'],
    ]);
    expect(cyc).not.toBeNull();
    expect(cyc?.[0]).toBe(cyc?.[cyc.length - 1]);
    expect(new Set(cyc)).toEqual(new Set(['a', 'b', 'c']));
  });

  it('tự phụ thuộc → vòng', () => {
    expect(findDependencyCycle([['a', 'a']])).toEqual(['a', 'a']);
  });
});

describe('SCH-01: watchdog (scheduler) được đánh fail run treo', () => {
  it('running + fail bởi scheduler → failed; PM vẫn không được', () => {
    expect(decideTransition('running', 'fail', 'scheduler', OK)).toMatchObject({
      ok: true,
      to: 'failed',
    });
    expect(decideTransition('running', 'fail', 'pm', OK)).toMatchObject({
      ok: false,
      code: 'forbidden',
    });
  });
});
