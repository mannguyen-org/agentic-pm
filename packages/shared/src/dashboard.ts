/**
 * UI-02 · Dashboard: tiến độ dự án, ngày/tháng theo giờ Việt Nam, lịch chạy hôm nay.
 * Dùng chung cho API (tính số liệu) và Console (hiển thị).
 */
import type { TaskState } from './task-state.js';
import { PHASE_CODES, type PhaseCode } from './lifecycle.js';

/** Múi giờ của PM. Việt Nam không có giờ mùa hè nên lệch cố định +07:00. */
export const PM_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PhaseStatus = 'pending' | 'active' | 'awaiting_gate' | 'approved';
export interface PhaseProgress {
  code: PhaseCode;
  status: PhaseStatus;
}
export interface ProgressInput {
  projectStatus: 'active' | 'paused' | 'done';
  phases: readonly PhaseProgress[];
  /** Trạng thái task của phase hiện tại (project.currentPhase). */
  currentPhaseTasks: readonly TaskState[];
}

/**
 * % tiến độ = (số phase đã duyệt gate + tỉ lệ task approved của phase hiện tại) / 8, làm tròn xuống.
 * Task rejected bị loại khỏi mẫu số (không còn là việc phải làm). Dự án done = 100.
 */
export function projectProgress(input: ProgressInput): number {
  if (input.projectStatus === 'done') return 100;
  const approved = input.phases.filter((p) => p.status === 'approved').length;
  const live = input.currentPhaseTasks.filter((s) => s !== 'rejected');
  const ratio = live.length === 0 ? 0 : live.filter((s) => s === 'approved').length / live.length;
  const pct = Math.floor(((approved + ratio) / PHASE_CODES.length) * 100);
  return Math.min(100, pct);
}

export interface LocalDay {
  /** YYYY-MM-DD theo giờ Việt Nam. */
  date: string;
  dayStart: Date;
  dayEnd: Date;
  monthStart: Date;
  /** Thời điểm HH:mm của ngày này (giờ Việt Nam). */
  at(hhmm: string): Date;
}

/** Ngày hiện tại theo giờ Việt Nam, trả các mốc dưới dạng Date (UTC) để truy vấn DB. */
export function localDay(now: Date): LocalDay {
  const local = new Date(now.getTime() + OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const dayStart = new Date(Date.UTC(y, m, d) - OFFSET_MS);
  return {
    date: `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    dayStart,
    dayEnd: new Date(dayStart.getTime() + DAY_MS),
    monthStart: new Date(Date.UTC(y, m, 1) - OFFSET_MS),
    at(hhmm: string): Date {
      const [h = 0, min = 0] = hhmm.split(':').map(Number);
      return new Date(dayStart.getTime() + (h * 60 + min) * 60 * 1000);
    },
  };
}

export type ScheduleJob = 'daily-run' | 'rework-run' | 'daily-report' | 'nightly-scan';
/** Job có số liệu run trong DB (đếm theo khung giờ). */
export type CountedJob = 'daily-run' | 'rework-run';

export interface ScheduleEntry {
  time: string;
  job: ScheduleJob;
  label: string;
  /** Chạy lúc rạng sáng hôm sau (02:00), hiện ở cuối lịch hôm nay. */
  nextDay?: boolean;
}

/** Lịch hằng ngày, design mục 11 (watchdog 15 phút không hiện trên Dashboard). */
export const DAILY_SCHEDULE: readonly ScheduleEntry[] = [
  { time: '08:00', job: 'daily-run', label: 'daily-run' },
  { time: '13:00', job: 'rework-run', label: 'rework-run' },
  { time: '18:00', job: 'daily-report', label: 'Báo cáo Telegram' },
  { time: '02:00', job: 'nightly-scan', label: 'nightly-scan + backup', nextDay: true },
];

const COUNTED: readonly CountedJob[] = ['daily-run', 'rework-run'];

/** Khung giờ đếm run cho từng job: daily-run 08:00–13:00, rework-run 13:00–hết ngày. */
export function scheduleWindows(day: LocalDay): Record<CountedJob, { from: Date; to: Date }> {
  return {
    'daily-run': { from: day.at('08:00'), to: day.at('13:00') },
    'rework-run': { from: day.at('13:00'), to: day.dayEnd },
  };
}

export interface ScheduleRunStats {
  total: number;
  running: number;
}
/** upcoming: chưa tới giờ · running: còn run đang chạy · done: xong · passed: đã qua giờ (không có số liệu). */
export type ScheduleState = 'upcoming' | 'running' | 'done' | 'passed';
export interface ScheduleItem extends ScheduleEntry {
  state: ScheduleState;
  /** Số run trong khung giờ, null nếu chưa tới giờ hoặc job không có số liệu run. */
  runs: number | null;
}

export function buildSchedule(
  now: Date,
  stats: Partial<Record<CountedJob, ScheduleRunStats>>,
): ScheduleItem[] {
  const day = localDay(now);
  return DAILY_SCHEDULE.map((entry) => {
    if (entry.nextDay || now < day.at(entry.time))
      return { ...entry, state: 'upcoming', runs: null };
    if (!(COUNTED as readonly string[]).includes(entry.job)) {
      return { ...entry, state: 'passed', runs: null };
    }
    const s = stats[entry.job as CountedJob] ?? { total: 0, running: 0 };
    return { ...entry, state: s.running > 0 ? 'running' : 'done', runs: s.total };
  });
}
