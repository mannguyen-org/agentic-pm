/**
 * Workflow engine: state machine của Task (API-04, docs/design/diagrams/d4_state.mmd).
 * Hàm thuần, dùng chung cho API (quyết định chuyển trạng thái) và Console (bật/tắt nút).
 */
import type { TaskState } from './task-state.js';

export const TASK_EVENTS = [
  'queue',
  'start',
  'complete',
  'fail',
  'retry',
  'block',
  'unblock',
  'approve',
  'request_changes',
  'reject',
  'requeue',
] as const;
export type TaskEvent = (typeof TASK_EVENTS)[number];

/** Ai được bắn sự kiện: PM (người), scheduler và runner (service token). */
export type TaskActorRole = 'pm' | 'scheduler' | 'runner';

/** Lý do một lần chạy thất bại (tập con của RunExitStatus). */
/** cancelled: PM huỷ run (RUN-03), không retry tự động. */
export const TASK_FAILURES = ['failed', 'timeout', 'budget_exceeded', 'cancelled'] as const;
export type TaskFailure = (typeof TASK_FAILURES)[number];

export type PhaseState = 'pending' | 'active' | 'awaiting_gate' | 'approved';

/** Retry tối đa 2 lần (design 5.1): được chạy tối đa 3 lần. */
export const MAX_RETRIES = 2;

export interface GuardContext {
  /** Số lần đã chạy. */
  attempt: number;
  lastFailure: TaskFailure | null;
  /** Trạng thái các task mà task này phụ thuộc. */
  dependencies: readonly TaskState[];
  phaseStatus: PhaseState;
  /** Ngân sách token dự án (lựa chọn 4a); limit null = không giới hạn. */
  budget: { limit: number | null; used: number };
}

export type TaskGuard =
  | 'dependencies_approved'
  | 'phase_active'
  | 'budget_available'
  | 'retries_left'
  | 'retries_exhausted';

export type TaskDomainEvent =
  | 'task.queued'
  | 'task.blocked'
  | 'task.approved'
  | 'task.changes_requested'
  | 'task.rejected'
  | 'run.started'
  | 'run.completed'
  | 'run.failed';

export type AttemptEffect = 'increment' | 'reset' | 'keep';

export type TransitionDecision =
  | { ok: true; to: TaskState; attempt: AttemptEffect; domainEvent: TaskDomainEvent }
  | {
      ok: false;
      code: 'invalid_transition' | 'forbidden' | 'guard_failed';
      guard?: TaskGuard;
      reason: string;
    };

interface Rule {
  from: TaskState;
  to: TaskState;
  roles: readonly TaskActorRole[];
  domainEvent: TaskDomainEvent;
  attempt: AttemptEffect;
  guards: readonly TaskGuard[];
}

const QUEUE_GUARDS: readonly TaskGuard[] = [
  'dependencies_approved',
  'phase_active',
  'budget_available',
];

export const TASK_TRANSITIONS: Readonly<Record<TaskEvent, Rule>> = {
  queue: {
    from: 'draft',
    to: 'queued',
    roles: ['pm', 'scheduler'],
    domainEvent: 'task.queued',
    attempt: 'keep',
    guards: QUEUE_GUARDS,
  },
  start: {
    from: 'queued',
    to: 'running',
    roles: ['runner'],
    domainEvent: 'run.started',
    attempt: 'increment',
    guards: [],
  },
  complete: {
    from: 'running',
    to: 'awaiting_review',
    roles: ['runner'],
    domainEvent: 'run.completed',
    attempt: 'keep',
    guards: [],
  },
  fail: {
    from: 'running',
    to: 'failed',
    // SCH-01: watchdog (scheduler) đánh fail run treo khi runner chết
    roles: ['runner', 'scheduler'],
    domainEvent: 'run.failed',
    attempt: 'keep',
    guards: [],
  },
  retry: {
    from: 'failed',
    to: 'queued',
    roles: ['pm', 'scheduler'],
    domainEvent: 'task.queued',
    attempt: 'keep',
    guards: ['retries_left', ...QUEUE_GUARDS],
  },
  block: {
    from: 'failed',
    to: 'blocked',
    roles: ['scheduler'],
    domainEvent: 'task.blocked',
    attempt: 'keep',
    guards: ['retries_exhausted'],
  },
  unblock: {
    from: 'blocked',
    to: 'queued',
    roles: ['pm'],
    domainEvent: 'task.queued',
    attempt: 'reset',
    guards: QUEUE_GUARDS,
  },
  approve: {
    from: 'awaiting_review',
    to: 'approved',
    roles: ['pm'],
    domainEvent: 'task.approved',
    attempt: 'keep',
    guards: [],
  },
  request_changes: {
    from: 'awaiting_review',
    to: 'changes_requested',
    roles: ['pm'],
    domainEvent: 'task.changes_requested',
    attempt: 'keep',
    guards: [],
  },
  reject: {
    from: 'awaiting_review',
    to: 'rejected',
    roles: ['pm'],
    domainEvent: 'task.rejected',
    attempt: 'keep',
    guards: [],
  },
  requeue: {
    from: 'changes_requested',
    to: 'queued',
    roles: ['pm', 'scheduler'],
    domainEvent: 'task.queued',
    attempt: 'reset',
    guards: QUEUE_GUARDS,
  },
};

const outOfRetries = (ctx: GuardContext): boolean =>
  ctx.attempt > MAX_RETRIES ||
  ctx.lastFailure === 'budget_exceeded' ||
  ctx.lastFailure === 'cancelled';

const GUARDS: Readonly<
  Record<TaskGuard, { check: (ctx: GuardContext) => boolean; reason: string }>
> = {
  dependencies_approved: {
    check: (ctx) => ctx.dependencies.every((s) => s === 'approved'),
    reason: 'Còn task phụ thuộc chưa được duyệt',
  },
  phase_active: {
    check: (ctx) => ctx.phaseStatus === 'active',
    reason: 'Phase chưa mở hoặc đã khoá chờ gate',
  },
  budget_available: {
    check: (ctx) => ctx.budget.limit === null || ctx.budget.used < ctx.budget.limit,
    reason: 'Dự án đã dùng hết ngân sách token',
  },
  retries_left: {
    check: (ctx) => !outOfRetries(ctx),
    reason: `Đã hết ${MAX_RETRIES} lần retry hoặc lỗi do hết ngân sách`,
  },
  retries_exhausted: {
    check: outOfRetries,
    reason: 'Còn lượt retry, chưa được block',
  },
};

export function decideTransition(
  state: TaskState,
  event: TaskEvent,
  role: TaskActorRole,
  ctx: GuardContext,
): TransitionDecision {
  const rule = TASK_TRANSITIONS[event];
  if (rule.from !== state) {
    return {
      ok: false,
      code: 'invalid_transition',
      reason: `Không thể "${event}" khi task đang ở trạng thái ${state}`,
    };
  }
  if (!rule.roles.includes(role)) {
    return { ok: false, code: 'forbidden', reason: `Vai trò ${role} không được "${event}"` };
  }
  for (const guard of rule.guards) {
    if (!GUARDS[guard].check(ctx)) {
      return { ok: false, code: 'guard_failed', guard, reason: GUARDS[guard].reason };
    }
  }
  return { ok: true, to: rule.to, attempt: rule.attempt, domainEvent: rule.domainEvent };
}

/** Sự kiện mà role này bắn được ngay bây giờ (theo thứ tự TASK_EVENTS). */
export function allowedEvents(
  state: TaskState,
  role: TaskActorRole,
  ctx: GuardContext,
): TaskEvent[] {
  return TASK_EVENTS.filter((e) => decideTransition(state, e, role, ctx).ok);
}

/**
 * Tìm vòng trong đồ thị phụ thuộc (cạnh [task, phụ thuộc vào]).
 * Trả đường đi của vòng (đỉnh đầu = đỉnh cuối) hoặc null.
 */
export function findDependencyCycle(
  edges: ReadonlyArray<readonly [string, string]>,
): string[] | null {
  const next = new Map<string, string[]>();
  for (const [from, to] of edges) next.set(from, [...(next.get(from) ?? []), to]);
  const done = new Set<string>();
  const path: string[] = [];
  const onPath = new Set<string>();

  const visit = (node: string): string[] | null => {
    if (onPath.has(node)) return [...path.slice(path.indexOf(node)), node];
    if (done.has(node)) return null;
    path.push(node);
    onPath.add(node);
    for (const n of next.get(node) ?? []) {
      const cycle = visit(n);
      if (cycle) return cycle;
    }
    path.pop();
    onPath.delete(node);
    done.add(node);
    return null;
  };

  for (const node of next.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}
