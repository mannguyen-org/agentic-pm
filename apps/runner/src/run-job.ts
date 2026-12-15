import type { AgentJob, RunContext } from '@agentic-pm/shared';
import type { ApiClient } from './api-client.js';
import type { CancelWatcher } from './cancel.js';
import { createEventSink } from './event-sink.js';
import type { Executor, RunOutcome } from './executor.js';
import { prepareRepo, pushBranch } from './git.js';
import { createWorkspace, removeWorkspace } from './workspace.js';

export interface RunDeps {
  api: ApiClient;
  workspacesDir: string;
  heartbeat: { setRun(taskId: string | null): void };
  executor: Executor;
  log: (msg: string) => void;
  /** Lệnh huỷ qua Redis (4a); không có thì chỉ dựa vào phản hồi của API. */
  cancels?: Pick<CancelWatcher, 'watch'> | undefined;
  /** Secret cần che trong log (khoá Claude, token runner). */
  secrets?: string[] | undefined;
  flushMs?: number | undefined;
}

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Tín hiệu huỷ: nhận từ Redis hoặc từ phản hồi API; người đăng ký muộn vẫn được gọi. */
function cancelSignal() {
  let fired = false;
  const cbs: Array<() => void> = [];
  return {
    fire() {
      if (fired) return;
      fired = true;
      for (const cb of cbs.splice(0)) cb();
    },
    on(cb: () => void) {
      if (fired) cb();
      else cbs.push(cb);
    },
  };
}

/**
 * Một job: start → mở run → workspace → token repo → clone + branch → Claude → push →
 * đóng run → complete/fail. Lỗi giữa chừng báo fail (queue tự retry/block, RUN-01).
 * Luôn dọn workspace.
 */
export async function runJob(job: AgentJob, jobId: string, deps: RunDeps): Promise<void> {
  const started = await deps.api.transition(job.taskId, { event: 'start' });
  if (!started.ok) {
    deps.log(`task ${job.taskId}: start bị từ chối (${started.status}), bỏ job ${jobId}`);
    return;
  }
  deps.heartbeat.setRun(job.taskId);
  let run: RunContext;
  try {
    run = await deps.api.openRun(job.taskId);
  } catch (e) {
    deps.log(`task ${job.taskId}: không mở được run: ${errText(e)}`);
    deps.heartbeat.setRun(null);
    await deps.api.transition(job.taskId, { event: 'fail', reason: 'failed' });
    return;
  }

  const cancel = cancelSignal();
  const unwatch = deps.cancels?.watch(run.runId, () => cancel.fire());
  const sink = createEventSink({
    post: (events) => deps.api.postEvents(run.runId, events),
    flushMs: deps.flushMs,
    log: (m) => deps.log(`run ${run.runId}: ${m}`),
    secrets: deps.secrets,
    onCancel: () => cancel.fire(),
  });

  let dir: string | null = null;
  let outcome: RunOutcome = {
    status: 'failed',
    usage: { tokensIn: 0, tokensOut: 0 },
    costUsd: null,
  };
  try {
    dir = await createWorkspace(deps.workspacesDir, jobId);
    const access = await deps.api.repoAccess(job.taskId);
    sink.addSecret(access.token);
    sink.push('info', `clone ${access.cloneUrl}, branch ${access.branch}`);
    await prepareRepo({
      cloneUrl: access.cloneUrl,
      token: access.token,
      dir,
      branch: access.branch,
    });
    outcome = await deps.executor({ job, run, dir, sink, onCancel: (cb) => cancel.on(cb) });
    if (outcome.status === 'success') {
      await pushBranch({ dir, branch: access.branch, token: access.token });
      sink.push('info', `đã push ${access.branch}`);
    }
  } catch (e) {
    deps.log(`task ${job.taskId}: lỗi ${errText(e)}`);
    sink.push('error', errText(e));
    outcome = { ...outcome, status: 'failed' };
  } finally {
    unwatch?.();
    if (dir) await removeWorkspace(deps.workspacesDir, dir);
  }
  await sink.close();
  try {
    await deps.api.finishRun(run.runId, {
      exitStatus: outcome.status,
      tokensIn: outcome.usage.tokensIn,
      tokensOut: outcome.usage.tokensOut,
      costUsd: outcome.costUsd,
    });
  } catch (e) {
    deps.log(`run ${run.runId}: không đóng được run: ${errText(e)}`);
  }
  deps.heartbeat.setRun(null);
  const body =
    outcome.status === 'success'
      ? { event: 'complete' }
      : { event: 'fail', reason: outcome.status };
  const end = await deps.api.transition(job.taskId, body);
  deps.log(`task ${job.taskId}: ${body.event} → ${end.status}`);
}
