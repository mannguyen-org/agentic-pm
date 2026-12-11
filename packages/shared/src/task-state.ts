/**
 * Trạng thái của Task theo docs/design/diagrams/d4_state.mmd. Khung ban đầu (INF-02).
 * Luật chuyển trạng thái và guard sẽ làm theo TDD ở API-04.
 */
export const TASK_STATES = [
  'draft',
  'queued',
  'running',
  'awaiting_review',
  'changes_requested',
  'approved',
  'rejected',
  'failed',
  'blocked',
] as const;

export type TaskState = (typeof TASK_STATES)[number];

export function isTaskState(value: unknown): value is TaskState {
  return typeof value === 'string' && (TASK_STATES as readonly string[]).includes(value);
}
