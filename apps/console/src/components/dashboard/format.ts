import { PHASE_TEMPLATES } from '@agentic-pm/shared';
import type { PendingDto, RunsTodayDto } from '@/api/generated/model';
import type { Tone } from '@/components/ui/tone';

/** USD gọn như mock: $0.05, $12.4, $186, $1,235. */
export function formatUsd(n: number): string {
  if (n === 0) return '$0';
  const digits = n < 1 ? 2 : n < 100 ? 1 : 0;
  const s = n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  return `$${s}`;
}

export function phaseLabel(code: string): string {
  const t = PHASE_TEMPLATES.find((p) => p.code === code);
  return t ? `${code} · ${t.name}` : code;
}

type ChipInput = {
  status: string;
  pendingTasks: number;
  pendingGates: number;
  openBlockingQuestions: number;
};

/** Một chip trạng thái cho mỗi dự án, ưu tiên điều đang chặn tiến độ. */
export function projectChip(p: ChipInput): { text: string; tone: Tone } {
  if (p.openBlockingQuestions > 0) return { text: 'đợi khách', tone: 'gray' };
  if (p.pendingGates > 0) return { text: 'chờ gate', tone: 'orange' };
  if (p.pendingTasks > 0) return { text: 'chờ duyệt', tone: 'orange' };
  if (p.status === 'paused') return { text: 'tạm dừng', tone: 'gray' };
  return { text: 'đang chạy', tone: 'blue' };
}

export function waitingNote(n: number): string {
  return n === 0 ? 'Không dự án nào đợi khách' : `${n} dự án đang đợi khách trả lời Q&A`;
}

const join = (parts: Array<string | false>) => parts.filter(Boolean).join(' · ');

export function pendingNote(p: PendingDto): string {
  if (p.total === 0) return 'Không có việc chờ duyệt';
  return join([p.gates > 0 && `${p.gates} gate`, p.tasks > 0 && `${p.tasks} task`]);
}

export function runsNote(r: RunsTodayDto): string {
  if (r.total === 0) return 'Chưa có run nào';
  return join([
    r.failed > 0 && `${r.failed} failed`,
    r.succeeded > 0 && `${r.succeeded} xong`,
    r.running > 0 && `${r.running} đang chạy`,
    r.cancelled > 0 && `${r.cancelled} huỷ`,
  ]);
}

/** Đã chờ bao lâu: "15 phút", "3 giờ", "2 ngày". */
export function waitedFor(since: string, now: Date): string {
  const min = Math.floor((now.getTime() - new Date(since).getTime()) / 60_000);
  if (min < 1) return 'vừa xong';
  if (min < 60) return `${min} phút`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} giờ`;
  return `${Math.floor(h / 24)} ngày`;
}
