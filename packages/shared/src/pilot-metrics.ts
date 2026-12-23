/**
 * QA-02: KPI pilot theo design §15.1, tính thuần từ dữ liệu của một dự án.
 * - First-pass approval rate: % task mà quyết định đầu tiên của PM là duyệt (mục tiêu ≥ 60%).
 * - Thời gian chờ duyệt: từ lúc vào awaiting_review tới lúc rời (PM quyết định), trung vị < 12 giờ.
 * - Chi phí: tổng cost_usd của các run, theo phase.
 */
import { PHASE_CODES } from './lifecycle.js';
import type { RunExitStatus } from './run-events.js';

export const PILOT_TARGETS = { firstPassRate: 0.6, reviewWaitHours: 12 } as const;

export interface PilotMetricsInput {
  now: Date;
  tasks: ReadonlyArray<{ id: string; phase: string; title: string }>;
  /** Chuyển trạng thái của task (domain event có payload from/to). */
  transitions: ReadonlyArray<{ taskId: string; from: string; to: string; at: Date }>;
  reviews: ReadonlyArray<{ taskId: string; decision: 'approve' | 'changes' | 'reject'; at: Date }>;
  /** status null = run chưa kết thúc. */
  runs: ReadonlyArray<{ taskId: string; costUsd: number; status: RunExitStatus | null }>;
}

export interface PilotMetrics {
  firstPass: {
    /** Số task đã có ít nhất một quyết định của PM. */
    decided: number;
    firstTime: number;
    rate: number | null;
    meetsTarget: boolean | null;
  };
  reviewWait: {
    /** Số lần chờ đã có quyết định (một task có thể chờ nhiều lần qua các vòng sửa). */
    decided: number;
    medianHours: number | null;
    maxHours: number | null;
    overTarget: number;
    pending: number;
    oldestPendingHours: number | null;
    meetsTarget: boolean | null;
  };
  cost: {
    totalUsd: number;
    runs: number;
    failedRuns: number;
    byPhase: Array<{ phase: string; usd: number; runs: number }>;
  };
}

const AWAITING = 'awaiting_review';
const hours = (ms: number) => Math.round((ms / 3_600_000) * 10) / 10;
const money = (v: number) => Math.round(v * 10_000) / 10_000;

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

export function pilotMetrics(input: PilotMetricsInput): PilotMetrics {
  // First-pass: quyết định sớm nhất của mỗi task.
  const first = new Map<string, { decision: string; at: number }>();
  for (const r of input.reviews) {
    const t = r.at.getTime();
    const cur = first.get(r.taskId);
    if (!cur || t < cur.at) first.set(r.taskId, { decision: r.decision, at: t });
  }
  const firstTime = [...first.values()].filter((f) => f.decision === 'approve').length;
  const rate = first.size ? firstTime / first.size : null;

  // Thời gian chờ: ghép lần vào awaiting_review với lần rời gần nhất sau đó.
  const sorted = [...input.transitions].sort((a, b) => a.at.getTime() - b.at.getTime());
  const open = new Map<string, number>();
  const waits: number[] = [];
  for (const e of sorted) {
    if (e.to === AWAITING) open.set(e.taskId, e.at.getTime());
    else if (e.from === AWAITING) {
      const since = open.get(e.taskId);
      if (since === undefined) continue;
      waits.push(hours(e.at.getTime() - since));
      open.delete(e.taskId);
    }
  }
  const pendingSince = [...open.values()];
  const med = median(waits);

  // Chi phí theo phase, giữ thứ tự P0…P7, task không rõ phase xếp cuối.
  const phaseOf = new Map(input.tasks.map((t) => [t.id, t.phase]));
  const byPhase = new Map<string, { usd: number; runs: number }>();
  let total = 0;
  let failed = 0;
  for (const r of input.runs) {
    total += r.costUsd;
    if (r.status !== null && r.status !== 'success') failed += 1;
    const p = phaseOf.get(r.taskId) ?? '?';
    const cur = byPhase.get(p) ?? { usd: 0, runs: 0 };
    byPhase.set(p, { usd: cur.usd + r.costUsd, runs: cur.runs + 1 });
  }
  const order = (p: string) => {
    const i = (PHASE_CODES as readonly string[]).indexOf(p);
    return i < 0 ? PHASE_CODES.length : i;
  };

  return {
    firstPass: {
      decided: first.size,
      firstTime,
      rate,
      meetsTarget: rate === null ? null : rate >= PILOT_TARGETS.firstPassRate,
    },
    reviewWait: {
      decided: waits.length,
      medianHours: med,
      maxHours: waits.length ? Math.max(...waits) : null,
      overTarget: waits.filter((w) => w > PILOT_TARGETS.reviewWaitHours).length,
      pending: pendingSince.length,
      oldestPendingHours: pendingSince.length
        ? hours(input.now.getTime() - Math.min(...pendingSince))
        : null,
      meetsTarget: med === null ? null : med < PILOT_TARGETS.reviewWaitHours,
    },
    cost: {
      totalUsd: money(total),
      runs: input.runs.length,
      failedRuns: failed,
      byPhase: [...byPhase.entries()]
        .sort(([a], [b]) => order(a) - order(b))
        .map(([phase, v]) => ({ phase, usd: money(v.usd), runs: v.runs })),
    },
  };
}
