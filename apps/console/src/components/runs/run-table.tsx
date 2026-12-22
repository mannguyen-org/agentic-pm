'use client';

import type { RunListItemDto } from '@/api/generated/model';
import { formatUsd } from '@/components/dashboard/format';
import { Chip } from '@/components/ui/chip';
import { retryEvent, runLook } from '@/lib/runs/runs';
import { cn } from '@/lib/utils';

export function duration(r: RunListItemDto, now: Date): string {
  const end = r.endedAt ? new Date(r.endedAt) : now;
  const min = Math.max(0, Math.round((end.getTime() - new Date(r.startedAt).getTime()) / 60_000));
  return min < 60 ? `${min} phút` : `${Math.floor(min / 60)} giờ ${min % 60} phút`;
}
const tokens = (r: RunListItemDto) => `${Math.round((r.tokensIn + r.tokensOut) / 1000)}k`;
const agent = (r: RunListItemDto) =>
  `${r.agentRole}${r.skillVersion ? ` · ${r.skillVersion}` : ''}`;

type Act = { run: RunListItemDto; busy: boolean };

function Actions({
  run,
  busy,
  onCancel,
  onRetry,
}: Act & { onCancel: (r: RunListItemDto) => void; onRetry: (r: RunListItemDto) => void }) {
  const retry = retryEvent(run.task.status, run.status);
  const base =
    'min-h-9 cursor-pointer rounded-full border bg-white/70 px-3 text-[13px] font-semibold whitespace-nowrap disabled:cursor-default disabled:opacity-50';
  if (run.status === 'running') {
    return (
      <button
        type="button"
        disabled={busy || run.cancelRequested}
        onClick={(e) => {
          e.stopPropagation();
          onCancel(run);
        }}
        aria-label={`Huỷ run ${run.task.title}`}
        className={cn(base, 'border-[rgb(255_59_48/0.35)] text-[#b3221a]')}
      >
        {run.cancelRequested ? 'Đang huỷ' : 'Huỷ'}
      </button>
    );
  }
  if (retry) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          onRetry(run);
        }}
        aria-label={`Chạy lại ${run.task.title}`}
        className={cn(base, 'border-[rgb(10_108_255/0.35)] text-[#0a55c2]')}
      >
        Chạy lại
      </button>
    );
  }
  return null;
}

/** Bảng run (desktop/tablet) và thẻ (phone), bấm để xem log (4a). */
export function RunTable({
  runs,
  selected,
  now,
  busy,
  onSelect,
  onCancel,
  onRetry,
}: {
  runs: RunListItemDto[];
  selected: string | null;
  now: Date;
  busy: boolean;
  onSelect: (r: RunListItemDto) => void;
  onCancel: (r: RunListItemDto) => void;
  onRetry: (r: RunListItemDto) => void;
}) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
          <caption className="sr-only">Danh sách run, bấm một dòng để xem log</caption>
          <thead>
            <tr className="text-left text-xs font-semibold text-ink-2">
              {[
                'Dự án',
                'Task',
                'Agent · Skill',
                'Thời gian',
                'Token',
                'Chi phí',
                'Trạng thái',
              ].map((h) => (
                <th key={h} scope="col" className="border-b border-black/10 px-3.5 py-2.5">
                  {h}
                </th>
              ))}
              <th scope="col" className="border-b border-black/10 px-3.5 py-2.5">
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const look = runLook(r.status, r.cancelRequested);
              const on = r.id === selected;
              return (
                <tr
                  key={r.id}
                  onClick={() => onSelect(r)}
                  className={cn(
                    'cursor-pointer hover:bg-white/50',
                    on && 'bg-[rgb(10_108_255/0.08)]',
                  )}
                >
                  <td className="border-b border-black/5 px-3.5 py-3 font-semibold">
                    {r.project.code}
                  </td>
                  <td className="border-b border-black/5 px-3.5 py-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(r);
                      }}
                      aria-pressed={on}
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-ink hover:text-accent"
                    >
                      {r.task.title}
                    </button>
                    {r.task.attempt > 1 ? (
                      <span className="ml-1.5 text-xs text-ink-2">lần {r.task.attempt}</span>
                    ) : null}
                  </td>
                  <td className="border-b border-black/5 px-3.5 py-3 text-ink-2">{agent(r)}</td>
                  <td className="border-b border-black/5 px-3.5 py-3 whitespace-nowrap">
                    {duration(r, now)}
                  </td>
                  <td className="border-b border-black/5 px-3.5 py-3">{tokens(r)}</td>
                  <td className="border-b border-black/5 px-3.5 py-3">{formatUsd(r.costUsd)}</td>
                  <td className="border-b border-black/5 px-3.5 py-3">
                    <Chip tone={look.tone}>{look.text}</Chip>
                  </td>
                  <td className="border-b border-black/5 px-3.5 py-3 text-right">
                    <Actions run={r} busy={busy} onCancel={onCancel} onRetry={onRetry} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 md:hidden" aria-label="Danh sách run">
        {runs.map((r) => {
          const look = runLook(r.status, r.cancelRequested);
          return (
            <li key={r.id} className="flex items-center gap-2 rounded-2xl bg-white/55 p-3">
              <button
                type="button"
                onClick={() => onSelect(r)}
                className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left text-ink"
              >
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold">{r.task.title}</span>
                  <Chip tone={look.tone}>{look.text}</Chip>
                </span>
                <span className="text-xs text-ink-2">
                  {r.project.code} · {agent(r)}
                </span>
                <span className="text-xs text-ink-2">
                  {duration(r, now)} · {tokens(r)} token · {formatUsd(r.costUsd)}
                </span>
              </button>
              <Actions run={r} busy={busy} onCancel={onCancel} onRetry={onRetry} />
            </li>
          );
        })}
      </ul>
    </>
  );
}
