import { describe, expect, it } from 'vitest';
import { JOB_CRON, SCHEDULER_JOBS, WATCHDOG, isSchedulerJob, watchdogPlan } from './scheduler.js';

const NOW = new Date('2027-01-20T08:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

describe('danh sách job và lịch (design mục 11)', () => {
  it('bốn job, cron đúng giờ Việt Nam (server Coolify chạy Asia/Ho_Chi_Minh)', () => {
    expect(SCHEDULER_JOBS).toEqual(['daily-run', 'rework-run', 'watchdog', 'nightly-scan']);
    expect(JOB_CRON).toEqual({
      'daily-run': '0 8 * * *',
      'rework-run': '0 13 * * *',
      watchdog: '*/15 * * * *',
      'nightly-scan': '0 2 * * *',
    });
    expect(isSchedulerJob('watchdog')).toBe(true);
    expect(isSchedulerJob('daily-report')).toBe(false);
  });
});

describe('watchdogPlan', () => {
  it('run treo: quá timeout + 10 phút và im lặng hơn 10 phút', () => {
    const plan = watchdogPlan(
      {
        openRuns: [
          // 45 + 10 = 55 phút; chạy 60 phút, log cuối 20 phút trước → treo
          { runId: 'r1', taskId: 't1', startedAt: ago(60), lastEventAt: ago(20), timeoutMin: 45 },
          // quá giờ nhưng vừa có log 2 phút trước → runner còn sống, chưa gỡ
          { runId: 'r2', taskId: 't2', startedAt: ago(60), lastEventAt: ago(2), timeoutMin: 45 },
          // chưa quá timeout + grace
          { runId: 'r3', taskId: 't3', startedAt: ago(50), lastEventAt: null, timeoutMin: 45 },
          // không có log nào, quá 90 + 10
          { runId: 'r4', taskId: 't4', startedAt: ago(101), lastEventAt: null, timeoutMin: 90 },
        ],
        dispatched: [],
        running: [],
      },
      NOW,
    );
    expect(plan.timeoutRuns).toEqual([
      { runId: 'r1', taskId: 't1' },
      { runId: 'r4', taskId: 't4' },
    ]);
  });

  it('job đã giao quá 30 phút mà chưa mở run → giao lại', () => {
    const plan = watchdogPlan(
      {
        openRuns: [],
        dispatched: [
          { taskId: 'a', dispatchedAt: ago(31) },
          { taskId: 'b', dispatchedAt: ago(29) },
        ],
        running: [],
      },
      NOW,
    );
    expect(plan.redispatch).toEqual(['a']);
    expect(WATCHDOG).toEqual({ graceMin: 10, dispatchTimeoutMin: 30 });
  });

  it('task running không còn run mở, quá 10 phút → fail; run treo của chính nó không tính trùng', () => {
    const plan = watchdogPlan(
      {
        openRuns: [
          { runId: 'r9', taskId: 'x', startedAt: ago(200), lastEventAt: null, timeoutMin: 45 },
        ],
        dispatched: [],
        running: [
          { taskId: 'o1', updatedAt: ago(11), hasOpenRun: false },
          { taskId: 'o2', updatedAt: ago(5), hasOpenRun: false },
          { taskId: 'o3', updatedAt: ago(60), hasOpenRun: true },
          { taskId: 'x', updatedAt: ago(200), hasOpenRun: true },
        ],
      },
      NOW,
    );
    expect(plan.orphanTasks).toEqual(['o1']);
    expect(plan.timeoutRuns).toEqual([{ runId: 'r9', taskId: 'x' }]);
  });
});
