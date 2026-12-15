import type { AgentJob } from '@agentic-pm/shared';
import type { ApiClient } from './api-client.js';
import type { Executor, RunOutcome } from './executor.js';
import { prepareRepo } from './git.js';
import { createWorkspace, removeWorkspace } from './workspace.js';

export interface RunDeps {
  api: ApiClient;
  workspacesDir: string;
  heartbeat: { setRun(taskId: string | null): void };
  executor: Executor;
  log: (msg: string) => void;
}

/**
 * Một job: start → workspace → xin token repo → clone + branch → executor → complete/fail.
 * Lỗi giữa chừng báo fail (queue tự retry/block, RUN-01). Luôn dọn workspace.
 */
export async function runJob(job: AgentJob, jobId: string, deps: RunDeps): Promise<void> {
  const started = await deps.api.transition(job.taskId, { event: 'start' });
  if (!started.ok) {
    deps.log(`task ${job.taskId}: start bị từ chối (${started.status}), bỏ job ${jobId}`);
    return;
  }
  deps.heartbeat.setRun(job.taskId);
  let dir: string | null = null;
  let result: RunOutcome;
  try {
    dir = await createWorkspace(deps.workspacesDir, jobId);
    const access = await deps.api.repoAccess(job.taskId);
    await prepareRepo({
      cloneUrl: access.cloneUrl,
      token: access.token,
      dir,
      branch: access.branch,
    });
    result = await deps.executor({ job, dir, branch: access.branch, token: access.token });
  } catch (e) {
    deps.log(`task ${job.taskId}: lỗi ${String(e instanceof Error ? e.message : e)}`);
    result = { outcome: 'fail', reason: 'failed' };
  } finally {
    if (dir) await removeWorkspace(deps.workspacesDir, dir);
    deps.heartbeat.setRun(null);
  }
  const body =
    result.outcome === 'complete'
      ? { event: 'complete' }
      : { event: 'fail', reason: result.reason };
  const end = await deps.api.transition(job.taskId, body);
  deps.log(`task ${job.taskId}: ${body.event} → ${end.status}`);
}
