import type { AgentJob, TaskFailure } from '@agentic-pm/shared';
import { pushBranch } from './git.js';

export interface ExecContext {
  job: AgentJob;
  /** Workspace đã clone, đang đứng trên `branch`. */
  dir: string;
  branch: string;
  token: string;
}

export type RunOutcome = { outcome: 'complete' } | { outcome: 'fail'; reason: TaskFailure };

export type Executor = (ctx: ExecContext) => Promise<RunOutcome>;

/**
 * RUN-02: bản giữ chỗ, chỉ đẩy branch agent/<task> lên remote rồi báo complete.
 * RUN-03 thay bằng Claude Code headless. Không deploy production với executor này (4a).
 */
export const placeholderExecutor: Executor = async (ctx) => {
  await pushBranch({ dir: ctx.dir, branch: ctx.branch, token: ctx.token });
  return { outcome: 'complete' };
};
