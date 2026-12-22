/** SCH-01: job theo lịch (design mục 11) và quyết định của watchdog. */

export const SCHEDULER_JOBS = ['daily-run', 'rework-run', 'watchdog', 'nightly-scan'] as const;
export type SchedulerJob = (typeof SCHEDULER_JOBS)[number];

/** Cron theo giờ server (Coolify đặt Asia/Ho_Chi_Minh). */
export const JOB_CRON: Readonly<Record<SchedulerJob, string>> = {
  'daily-run': '0 8 * * *',
  'rework-run': '0 13 * * *',
  watchdog: '*/15 * * * *',
  'nightly-scan': '0 2 * * *',
};

export const JOB_EXECUTION_STATUSES = ['running', 'success', 'failed', 'skipped'] as const;
export type JobExecutionStatus = (typeof JOB_EXECUTION_STATUSES)[number];

export function isSchedulerJob(v: string): v is SchedulerJob {
  return (SCHEDULER_JOBS as readonly string[]).includes(v);
}

export const WATCHDOG = {
  /** Thêm sau timeout của run, và thời gian im lặng tối thiểu trước khi coi là treo. */
  graceMin: 10,
  /** Job đã giao mà runner chưa mở run sau chừng này phút thì giao lại. */
  dispatchTimeoutMin: 30,
} as const;

export interface OpenRunInfo {
  runId: string;
  taskId: string;
  startedAt: Date;
  /** Thời điểm dòng log cuối; null khi chưa có log. */
  lastEventAt: Date | null;
  timeoutMin: number;
}

export interface WatchdogInput {
  openRuns: readonly OpenRunInfo[];
  /** Task queued đã giao cho BullMQ (dispatchedAt khác null). */
  dispatched: ReadonlyArray<{ taskId: string; dispatchedAt: Date }>;
  running: ReadonlyArray<{ taskId: string; updatedAt: Date; hasOpenRun: boolean }>;
}

export interface WatchdogPlan {
  /** Đóng run với timeout rồi fail task (retry hoặc block theo luật RUN-01). */
  timeoutRuns: Array<{ runId: string; taskId: string }>;
  /** Trả chỗ (dispatchedAt = null) để dispatch giao lại. */
  redispatch: string[];
  /** Task running không còn run nào mở: fail. */
  orphanTasks: string[];
}

const minutesSince = (d: Date, now: Date) => (now.getTime() - d.getTime()) / 60_000;

export function watchdogPlan(input: WatchdogInput, now: Date): WatchdogPlan {
  const { graceMin, dispatchTimeoutMin } = WATCHDOG;
  const timeoutRuns = input.openRuns
    .filter(
      (r) =>
        minutesSince(r.startedAt, now) > r.timeoutMin + graceMin &&
        minutesSince(r.lastEventAt ?? r.startedAt, now) > graceMin,
    )
    .map((r) => ({ runId: r.runId, taskId: r.taskId }));
  const redispatch = input.dispatched
    .filter((d) => minutesSince(d.dispatchedAt, now) > dispatchTimeoutMin)
    .map((d) => d.taskId);
  const orphanTasks = input.running
    .filter((t) => !t.hasOpenRun && minutesSince(t.updatedAt, now) > graceMin)
    .map((t) => t.taskId);
  return { timeoutRuns, redispatch, orphanTasks };
}
