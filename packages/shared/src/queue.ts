/**
 * Hàng đợi job cho agent (RUN-01, design 5.1). Hàm thuần: API dùng để chọn task giao cho
 * runner, runner dùng schema để đọc job.
 */
import { z } from 'zod';
import { AGENT_ROLES, type PhaseCode } from './lifecycle.js';

export const QUEUE_NAME = 'agent-runs';

export interface QueueLimits {
  /** Số run song song tối đa của cả hệ thống. */
  global: number;
  /** Số run song song tối đa của một dự án. */
  perProject: number;
}

/** Toàn hệ thống 4, mỗi dự án 2 (cấu hình trong Settings). */
export const DEFAULT_QUEUE_LIMITS: QueueLimits = { global: 4, perProject: 2 };

/** Retry sau 10 phút (tối đa MAX_RETRIES lần, xem task-machine). */
export const RETRY_BACKOFF_MS = 10 * 60 * 1000;

/** Khi vai trò chưa có agent_profile. */
export const DEFAULT_RUN_SETTINGS = { model: 'sonnet', budgetTokens: 200_000 } as const;

/** Timeout mỗi lần chạy: 45 phút, P3 implement 90 phút. */
export function runTimeoutMin(phase: PhaseCode): number {
  return phase === 'P3' ? 90 : 45;
}

export const TASK_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const agentJobSchema = z
  .object({
    taskId: z.uuid(),
    projectId: z.uuid(),
    /** Lần chạy thứ mấy của task (1 = lần đầu). */
    attempt: z.number().int().min(1),
    agentRole: z.enum(AGENT_ROLES),
    skill: z.string().min(1).max(100),
    model: z.string().min(1).max(100),
    budget: z
      .object({
        /** Token tối đa cho lần chạy này (agent_profile.budget_tokens). */
        maxTokens: z.number().int().positive(),
        /** Token còn lại của dự án; null = dự án không giới hạn. */
        projectRemaining: z.number().int().min(0).nullable(),
      })
      .strict(),
    timeoutMin: z.number().int().positive(),
    /** Chạy lại sau khi PM yêu cầu sửa. */
    rework: z.boolean(),
    /** Markdown feedback của PM (lớp 5 của prompt); rỗng nếu không phải rework. */
    feedback: z.string().max(200_000),
  })
  .strict();
export type AgentJob = z.infer<typeof agentJobSchema>;

/** Task queued chưa giao, đủ thông tin để xếp hàng. */
export interface DispatchCandidate {
  taskId: string;
  projectId: string;
  rework: boolean;
  dueDate: Date | null;
  priority: TaskPriority;
  /** Lúc vào hàng đợi: chờ lâu hơn thì trước. */
  queuedAt: Date;
}

const PRIORITY_RANK: Readonly<Record<TaskPriority, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Rework trước, rồi deadline gần hơn (không deadline xếp sau), rồi priority, rồi chờ lâu hơn. */
export function compareCandidates(a: DispatchCandidate, b: DispatchCandidate): number {
  if (a.rework !== b.rework) return a.rework ? -1 : 1;
  const da = a.dueDate?.getTime() ?? Number.POSITIVE_INFINITY;
  const db = b.dueDate?.getTime() ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da < db ? -1 : 1;
  const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (pr !== 0) return pr;
  const qa = a.queuedAt.getTime();
  const qb = b.queuedAt.getTime();
  if (qa !== qb) return qa < qb ? -1 : 1;
  return a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0;
}

/**
 * Chọn task giao ngay theo thứ tự ưu tiên, không vượt giới hạn song song.
 * `occupied`: số chỗ đang bận theo dự án (task đang chạy hoặc đã giao chưa start).
 */
export function selectForDispatch(
  candidates: readonly DispatchCandidate[],
  occupied: ReadonlyMap<string, number>,
  limits: QueueLimits = DEFAULT_QUEUE_LIMITS,
): DispatchCandidate[] {
  if (!(limits.global >= 1 && limits.perProject >= 1)) {
    throw new RangeError('Giới hạn song song phải ≥ 1');
  }
  const perProject = new Map(occupied);
  let free = limits.global - [...occupied.values()].reduce((s, n) => s + n, 0);
  const picked: DispatchCandidate[] = [];
  for (const c of [...candidates].sort(compareCandidates)) {
    if (free <= 0) break;
    const used = perProject.get(c.projectId) ?? 0;
    if (used >= limits.perProject) continue;
    perProject.set(c.projectId, used + 1);
    free--;
    picked.push(c);
  }
  return picked;
}
