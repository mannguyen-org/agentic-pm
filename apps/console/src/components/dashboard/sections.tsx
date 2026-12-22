import Link from 'next/link';
import type {
  DashboardDto,
  DashboardProjectDto,
  InboxDto,
  ScheduleItemDto,
} from '@/api/generated/model';
import { Badge, Chip } from '@/components/ui/chip';
import { KpiTile } from '@/components/ui/kpi-tile';
import { Meter } from '@/components/ui/meter';
import { cn } from '@/lib/utils';
import {
  formatUsd,
  pendingNote,
  phaseLabel,
  projectChip,
  runsNote,
  waitedFor,
  waitingNote,
} from './format';

export function KpiRow({ kpis }: { kpis: DashboardDto['kpis'] }) {
  return (
    <section
      aria-label="Chỉ số hôm nay"
      className="grid grid-cols-2 gap-3 md:gap-4 desk:grid-cols-4"
    >
      <KpiTile
        label="Dự án đang chạy"
        value={String(kpis.activeProjects)}
        note={waitingNote(kpis.waitingOnCustomer)}
        href="/projects"
      />
      <KpiTile
        label="Đang chờ anh duyệt"
        value={String(kpis.pending.total)}
        note={pendingNote(kpis.pending)}
        tone={kpis.pending.total > 0 ? 'accent' : 'default'}
        href="/inbox"
      />
      <KpiTile
        label="Agent runs hôm nay"
        value={String(kpis.runsToday.total)}
        note={runsNote(kpis.runsToday)}
        tone={kpis.runsToday.failed > 0 ? 'danger' : 'default'}
        href="/runs"
      />
      <KpiTile
        label="Chi phí hôm nay"
        value={formatUsd(kpis.cost.today)}
        note={`Tháng này ${formatUsd(kpis.cost.month)}`}
        href="/reports"
      />
    </section>
  );
}

function Pending({ p }: { p: DashboardProjectDto }) {
  const parts = [
    p.pendingGates > 0 && `${p.pendingGates} gate`,
    p.pendingTasks > 0 && `${p.pendingTasks} task`,
  ];
  const text = parts.filter(Boolean).join(' · ');
  return text ? (
    <span className="font-semibold text-accent-strong">{text}</span>
  ) : (
    <span className="text-ink-2">–</span>
  );
}

export function ProjectsPanel({ projects }: { projects: DashboardProjectDto[] }) {
  return (
    <section
      aria-labelledby="dash-projects"
      className="glass min-w-0 flex-[999_1_560px] rounded-[26px] px-2 pt-[18px] pb-2"
    >
      <div className="flex items-center justify-between px-3.5 pb-2.5">
        <h2 id="dash-projects" className="m-0 text-lg font-bold">
          Dự án
        </h2>
        <Link href="/projects" className="text-sm font-semibold">
          Xem tất cả
        </Link>
      </div>
      {projects.length === 0 ? (
        <p className="m-0 px-3.5 pb-4 text-sm text-ink-2">
          Chưa có dự án nào đang chạy. Bấm “Tạo dự án” để bắt đầu.
        </p>
      ) : (
        <>
          {/* Tablet, desktop: bảng */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[620px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-ink-2">
                  <th scope="col" className="w-[30%] px-3.5 py-2">
                    Dự án
                  </th>
                  <th scope="col" className="w-[20%] px-3.5 py-2">
                    Phase
                  </th>
                  <th scope="col" className="w-[22%] px-3.5 py-2">
                    Tiến độ
                  </th>
                  <th scope="col" className="w-[12%] px-3.5 py-2">
                    Chờ duyệt
                  </th>
                  <th scope="col" className="w-[16%] px-3.5 py-2">
                    Trạng thái
                  </th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => {
                  const chip = projectChip(p);
                  return (
                    <tr key={p.id} className="border-t border-[rgb(60_60_67/0.10)]">
                      <th scope="row" className="px-3.5 py-3 text-left">
                        <Link href={`/projects/${p.id}`} className="flex flex-col gap-0.5 text-ink">
                          <span className="font-semibold">{p.code}</span>
                          <span className="text-xs font-normal text-ink-2">
                            {p.customer ?? p.name}
                          </span>
                        </Link>
                      </th>
                      <td className="px-3.5 py-3">{phaseLabel(p.currentPhase)}</td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-2.5">
                          <Meter
                            value={p.progress}
                            label={`Tiến độ ${p.code}`}
                            className="flex-1"
                          />
                          <span className="w-9 text-right text-xs font-semibold tabular-nums">
                            {p.progress}%
                          </span>
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <Pending p={p} />
                      </td>
                      <td className="px-3.5 py-3">
                        <Chip tone={chip.tone}>{chip.text}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Phone: thẻ */}
          <ul className="m-0 flex list-none flex-col gap-1 p-0 md:hidden">
            {projects.map((p) => {
              const chip = projectChip(p);
              return (
                <li key={p.id}>
                  <Link
                    href={`/projects/${p.id}`}
                    className="flex flex-col gap-2 rounded-2xl px-3.5 py-3 text-ink"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{p.code}</span>
                      <Chip tone={chip.tone}>{chip.text}</Chip>
                    </span>
                    <span className="text-xs text-ink-2">
                      {phaseLabel(p.currentPhase)} · {p.customer ?? p.name}
                    </span>
                    <span className="flex items-center gap-2.5">
                      <Meter value={p.progress} label={`Tiến độ ${p.code}`} className="flex-1" />
                      <span className="text-xs font-semibold tabular-nums">{p.progress}%</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

export function InboxPanel({ inbox, total, now }: { inbox: InboxDto; total: number; now: Date }) {
  const empty = inbox.tasks.length + inbox.gates.length === 0;
  return (
    <section aria-labelledby="dash-inbox" className="glass rounded-[26px] px-2.5 pt-[18px] pb-2.5">
      <div className="flex items-center justify-between px-3 pb-2">
        <h2 id="dash-inbox" className="m-0 text-lg font-bold">
          Review Inbox
        </h2>
        <Link href="/inbox" className="text-sm font-semibold">
          Xem tất cả {total}
        </Link>
      </div>
      {empty ? (
        <p className="m-0 px-3 pb-3 text-sm text-ink-2">Không có việc chờ anh duyệt.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {inbox.gates.map((g) => (
            <li key={g.id}>
              <Link
                href={`/projects/${g.projectId}`}
                className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-ink"
              >
                <Badge tone="orange">{g.code}</Badge>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">
                    {g.projectCode} · Duyệt {phaseLabel(g.phase)}
                  </span>
                  <span className="text-xs text-ink-2">Mọi task của phase đã duyệt</span>
                </span>
              </Link>
            </li>
          ))}
          {inbox.tasks.map((t) => (
            <li key={t.id}>
              <Link
                href={`/inbox/${t.id}`}
                className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-ink"
              >
                <Badge tone={t.agentRole === 'developer' ? 'blue' : 'purple'}>
                  {t.agentRole === 'developer' ? 'PR' : 'DOC'}
                </Badge>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">
                    {t.projectCode} · {t.title}
                  </span>
                  <span className="text-xs text-ink-2">
                    {t.agentRole}
                    {t.attempt > 1 ? ` · lần ${t.attempt}` : ''}
                  </span>
                </span>
                <span className="text-xs whitespace-nowrap text-ink-2">
                  {waitedFor(t.waitingSince, now)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const STATE: Record<string, { text: string; dot: string; cls: string }> = {
  failed: { text: 'lỗi', dot: 'bg-[#ff3b30]', cls: 'font-semibold text-tone-red-fg' },
  skipped: { text: 'bỏ qua', dot: 'bg-[rgb(60_60_67/0.35)]', cls: 'text-ink-2' },
  done: { text: 'xong', dot: 'bg-[#34c759]', cls: 'font-semibold text-tone-green-fg' },
  running: { text: 'đang chạy', dot: 'bg-accent', cls: 'font-semibold text-tone-blue-fg' },
  passed: { text: 'đã qua giờ', dot: 'bg-[rgb(60_60_67/0.35)]', cls: 'text-ink-2' },
  upcoming: {
    text: 'chờ',
    dot: 'border-2 border-[rgb(60_60_67/0.35)] bg-transparent',
    cls: 'text-ink-2',
  },
};

export function SchedulePanel({ schedule }: { schedule: ScheduleItemDto[] }) {
  return (
    <section aria-labelledby="dash-schedule" className="glass rounded-[26px] px-[22px] py-[18px]">
      <h2 id="dash-schedule" className="m-0 mb-3 text-lg font-bold">
        Lịch hôm nay
      </h2>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {schedule.map((s) => {
          // SCH-01: lần chạy job thật (job_execution) thắng trạng thái suy từ khung giờ.
          // API cũ chưa có `execution` → giữ cách cũ.
          const exec = s.execution ?? null;
          const key = exec ? (exec.status === 'success' ? 'done' : exec.status) : s.state;
          const st = STATE[key] ?? STATE['upcoming'];
          return (
            <li key={s.job} className="flex items-center gap-3 text-sm">
              <span aria-hidden="true" className={cn('size-2.5 flex-none rounded-full', st?.dot)} />
              <span className="w-12 font-semibold tabular-nums">{s.time}</span>
              <span className="flex-1">
                {s.label}
                {s.runs !== null ? ` · ${s.runs} run` : ''}
              </span>
              <span className={cn('text-xs', st?.cls)}>
                {st?.text}
                {exec?.trigger === 'manual' ? ' · chạy tay' : ''}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
