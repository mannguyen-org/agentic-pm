/**
 * REP-01 · Báo cáo hằng ngày (Hermes → Telegram lúc 18:00).
 * API dựng JSON theo mẫu §13.1 của thiết kế, kèm `text` đã soạn sẵn theo mẫu §12 (lựa chọn 1a):
 * Hermes gửi nguyên văn `text`, nên định dạng không phụ thuộc LLM.
 */
import { type GateCode, PHASE_TEMPLATES, type PhaseCode } from './lifecycle.js';

/** Telegram giới hạn 4096 ký tự/tin; chừa chỗ cho phần Hermes thêm vào. */
export const REPORT_TEXT_MAX = 3900;
/** Từ mức này (tỉ lệ token đã dùng / ngân sách) dự án bị tính đỏ. */
export const BUDGET_RED_RATIO = 0.9;
const LIST_MAX = 3;

export type ProjectHealth = 'red' | 'yellow' | 'green' | 'white';
const HEALTH_ORDER: readonly ProjectHealth[] = ['red', 'yellow', 'green', 'white'];
const HEALTH_ICON: Record<ProjectHealth, string> = {
  red: '🔴',
  yellow: '🟡',
  green: '🟢',
  white: '⚪',
};

export interface ReportTaskRef {
  id: string;
  title: string;
}

export interface ReportProjectInput {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'paused' | 'done';
  phase: PhaseCode;
  progress: number;
  /** Task được PM duyệt hôm nay (giờ VN). */
  doneToday: readonly ReportTaskRef[];
  /** Task đang chạy. */
  running: readonly ReportTaskRef[];
  /** Task chờ PM duyệt (awaiting_review). */
  pendingTasks: readonly ReportTaskRef[];
  /** Gate của phase đang chờ PM duyệt, nếu có. */
  pendingGate: GateCode | null;
  blocked: readonly ReportTaskRef[];
  /** Task failed không retry được nữa (hết lượt / hết ngân sách). */
  failed: readonly ReportTaskRef[];
  /** Câu hỏi blocking chưa có câu trả lời của khách. */
  openQuestions: number;
  tokens: { limit: number | null; used: number };
  costTodayUsd: number;
}

export interface ReportInput {
  /** YYYY-MM-DD theo giờ VN. */
  date: string;
  projects: readonly ReportProjectInput[];
  runs: { total: number; failed: number };
  costTodayUsd: number;
  costMonthUsd: number;
  budgetMonthUsd: number | null;
  /** URL gốc của PM Console, không có "/" cuối. */
  consoleUrl: string;
}

export interface ReportPendingReview {
  type: 'task' | 'gate';
  ref: string;
  url: string;
}

export interface DailyReportProject {
  code: string;
  name: string;
  health: ProjectHealth;
  phase: PhaseCode;
  progress: number;
  done_today: string[];
  running: string[];
  pending_review: ReportPendingReview[];
  blockers: string[];
  cost_today_usd: number;
}

export interface DailyReport {
  date: string;
  totals: {
    active_projects: number;
    pending_reviews: number;
    runs: number;
    failed_runs: number;
    cost_today_usd: number;
    cost_month_usd: number;
    budget_month_usd: number | null;
  };
  projects: DailyReportProject[];
  console_url: string;
  /** Tin Telegram soạn sẵn (≤ REPORT_TEXT_MAX ký tự). */
  text: string;
}

const budgetRatio = (p: ReportProjectInput): number | null =>
  p.tokens.limit && p.tokens.limit > 0 ? p.tokens.used / p.tokens.limit : null;

/** Lựa chọn 4a: đỏ → vàng → xanh; trắng = tạm dừng hoặc chỉ đang đợi khách. */
export function projectHealth(p: ReportProjectInput): ProjectHealth {
  if (p.status !== 'active') return 'white';
  const ratio = budgetRatio(p);
  if (p.blocked.length > 0 || p.failed.length > 0 || (ratio !== null && ratio >= BUDGET_RED_RATIO))
    return 'red';
  if (p.pendingGate || p.pendingTasks.length > 0) return 'yellow';
  if (p.openQuestions > 0) return 'white';
  return 'green';
}

function blockers(p: ReportProjectInput): string[] {
  const out = [
    ...p.blocked.map((t) => `${t.title} bị chặn`),
    ...p.failed.map((t) => `${t.title} lỗi, hết lượt thử`),
  ];
  const ratio = budgetRatio(p);
  if (ratio !== null && ratio >= BUDGET_RED_RATIO)
    out.push(`Đã dùng ${Math.floor(ratio * 100)}% ngân sách token`);
  if (p.openQuestions > 0) out.push(`Đợi khách trả lời ${p.openQuestions} câu hỏi`);
  return out;
}

export function buildDailyReport(input: ReportInput): DailyReport {
  const url = input.consoleUrl.replace(/\/+$/, '');
  const projects = input.projects
    .map((p): DailyReportProject => ({
      code: p.code,
      name: p.name,
      health: projectHealth(p),
      phase: p.phase,
      progress: p.progress,
      done_today: p.doneToday.map((t) => t.title),
      running: p.running.map((t) => t.title),
      pending_review: [
        ...(p.pendingGate
          ? [{ type: 'gate' as const, ref: p.pendingGate, url: `${url}/projects/${p.id}` }]
          : []),
        ...p.pendingTasks.map((t) => ({
          type: 'task' as const,
          ref: t.title,
          url: `${url}/inbox/${t.id}`,
        })),
      ],
      blockers: blockers(p),
      cost_today_usd: p.costTodayUsd,
    }))
    .sort(
      (a, b) =>
        HEALTH_ORDER.indexOf(a.health) - HEALTH_ORDER.indexOf(b.health) ||
        a.code.localeCompare(b.code),
    );
  const statusOf = new Map(input.projects.map((p) => [p.code, p] as const));

  const report: Omit<DailyReport, 'text'> = {
    date: input.date,
    totals: {
      active_projects: input.projects.filter((p) => p.status === 'active').length,
      pending_reviews: projects.reduce((n, p) => n + p.pending_review.length, 0),
      runs: input.runs.total,
      failed_runs: input.runs.failed,
      cost_today_usd: input.costTodayUsd,
      cost_month_usd: input.costMonthUsd,
      budget_month_usd: input.budgetMonthUsd,
    },
    projects,
    console_url: `${url}/inbox`,
  };
  return { ...report, text: renderText(report, (code) => statusOf.get(code)) };
}

function usd(n: number): string {
  if (n === 0) return '$0';
  const digits = n < 1 ? 2 : n < 100 ? 1 : 0;
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 })}`;
}

function phaseLabel(code: PhaseCode): string {
  const t = PHASE_TEMPLATES.find((p) => p.code === code);
  return t ? `${code} ${t.name}` : code;
}

function shortList(items: readonly string[]): string {
  const head = items.slice(0, LIST_MAX).join(', ');
  return items.length > LIST_MAX ? `${head} +${items.length - LIST_MAX}` : head;
}

function projectBlock(p: DailyReportProject, src: ReportProjectInput | undefined): string {
  const title = `${HEALTH_ICON[p.health]} ${p.code} · ${phaseLabel(p.phase)}`;
  if (p.health === 'white') {
    if (src?.status !== 'active') return `${title} · tạm dừng`;
    return `${title} · đợi khách trả lời ${src.openQuestions} câu hỏi`;
  }
  const lines = [`${title} · ${p.progress}%`];
  if (p.done_today.length > 0) lines.push(`✅ Xong: ${shortList(p.done_today)}`);
  if (p.running.length > 0) lines.push(`🔄 Đang chạy: ${shortList(p.running)}`);
  const tasks = p.pending_review.filter((r) => r.type === 'task').length;
  const gate = p.pending_review.find((r) => r.type === 'gate');
  const waiting = [tasks > 0 ? `${tasks} task` : '', gate ? `Gate ${gate.ref}` : ''].filter(
    Boolean,
  );
  if (waiting.length > 0) lines.push(`⏳ Chờ anh: ${waiting.join(', ')}`);
  for (const b of p.blockers) lines.push(`${b.startsWith('Đợi khách') ? '❓' : '⛔'} ${b}`);
  return lines.join('\n');
}

function renderText(
  r: Omit<DailyReport, 'text'>,
  source: (code: string) => ReportProjectInput | undefined,
): string {
  const [y, m, d] = r.date.split('-');
  const header = `📊 Báo cáo tiến độ · ${d}/${m}/${y}`;
  const t = r.totals;
  const footer = [
    `💰 Hôm nay: ${usd(t.cost_today_usd)} · Tháng: ${usd(t.cost_month_usd)}${
      t.budget_month_usd !== null ? ` / ${usd(t.budget_month_usd)}` : ''
    }`,
    t.runs === 0 ? '🤖 Chưa có run nào' : `🤖 ${t.runs} run · ${t.failed_runs} failed`,
    '',
    `📥 Review Inbox: ${r.console_url}`,
  ].join('\n');

  if (r.projects.length === 0)
    return [header, '', 'Không có dự án nào đang chạy.', '', footer].join('\n');

  const blocks: string[] = [];
  // Chừa chỗ cho dòng "… và N dự án khác".
  const budget = REPORT_TEXT_MAX - header.length - footer.length - 40;
  let used = 0;
  for (const p of r.projects) {
    const b = projectBlock(p, source(p.code));
    if (used + b.length + 2 > budget) break;
    blocks.push(b);
    used += b.length + 2;
  }
  const rest = r.projects.length - blocks.length;
  if (rest > 0) blocks.push(`… và ${rest} dự án khác (xem Dashboard)`);
  return [header, '', blocks.join('\n\n'), '', footer].join('\n');
}
