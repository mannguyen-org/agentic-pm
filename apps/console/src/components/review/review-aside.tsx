'use client';

import { useState } from 'react';
import type { ReviewViewDto } from '@/api/generated/model';
import { formatUsd } from '@/components/dashboard/format';
import { cn } from '@/lib/utils';

const DECISION: Record<string, string> = {
  approve: 'đã duyệt',
  changes: 'yêu cầu sửa',
  reject: 'từ chối',
};

const fmtTokens = (n: number) =>
  n >= 1000 ? `${Math.round(n / 1000).toLocaleString('vi-VN')}k` : n.toLocaleString('vi-VN');

function duration(start: string, end: string | null): string {
  if (!end) return 'đang chạy';
  const min = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000);
  return min < 60 ? `${min} phút` : `${Math.floor(min / 60)} giờ ${min % 60} phút`;
}

const card = 'glass flex flex-col gap-2 rounded-[22px] px-5 py-4';
const h2 = 'm-0 text-[15px] font-bold';

/** Cột phải (3a): checklist gate, tóm tắt agent, thông tin run & chi phí, nhận xét, lịch sử. */
export function ReviewAside({
  view,
  feedback,
  onFeedback,
  canDecide,
  tickBusy,
  onTick,
}: {
  view: ReviewViewDto;
  feedback: string;
  onFeedback: (v: string) => void;
  canDecide: boolean;
  tickBusy: boolean;
  onTick: (gateId: string, key: string, checked: boolean) => void;
}) {
  const { gate, run } = view;
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const gateOpen = gate?.status === 'open';
  return (
    <aside className="flex flex-col gap-3" aria-label="Thông tin duyệt">
      {gate ? (
        <section className={card} aria-labelledby="rv-checklist">
          <h2 id="rv-checklist" className={h2}>
            Checklist {gate.code} · {gate.name}
          </h2>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {gate.checklist.map((i) => {
              const checked = local[i.key] ?? i.checked;
              return (
                <li key={i.key}>
                  <label
                    className={cn(
                      'flex items-start gap-2.5 text-sm',
                      i.auto || !gateOpen ? 'cursor-default' : 'cursor-pointer',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-[#0a6cff]"
                      checked={checked}
                      disabled={i.auto || !gateOpen || tickBusy}
                      onChange={(e) => {
                        const v = e.target.checked;
                        setLocal((l) => ({ ...l, [i.key]: v }));
                        onTick(gate.id, i.key, v);
                      }}
                    />
                    <span className="flex-1">{i.item}</span>
                    {i.auto ? <span className="text-xs text-ink-2">tự động</span> : null}
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="m-0 text-xs text-ink-2">
            Checklist của gate cuối phase; duyệt task không cần đủ checklist.
          </p>
        </section>
      ) : null}

      <section className={card} aria-labelledby="rv-summary">
        <h2 id="rv-summary" className={h2}>
          Tóm tắt của agent
        </h2>
        <p className="m-0 text-sm whitespace-pre-line">
          {run?.summary ?? 'Agent không để lại tóm tắt.'}
        </p>
      </section>

      {run ? (
        <section className={card} aria-labelledby="rv-run">
          <h2 id="rv-run" className={h2}>
            Thông tin run
          </h2>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-2">Model</dt>
            <dd className="m-0">{run.model}</dd>
            <dt className="text-ink-2">Skill</dt>
            <dd className="m-0">{run.skillVersion ?? view.task.skill}</dd>
            <dt className="text-ink-2">Token</dt>
            <dd className="m-0">
              {fmtTokens(run.tokensIn)} vào · {fmtTokens(run.tokensOut)} ra
            </dd>
            <dt className="text-ink-2">Chi phí · thời gian</dt>
            <dd className="m-0">
              {formatUsd(run.costUsd)} · {duration(run.startedAt, run.endedAt)}
            </dd>
          </dl>
        </section>
      ) : null}

      {canDecide ? (
        <section className={card}>
          <label htmlFor="rv-feedback" className={h2}>
            Nhận xét cho lần chạy sau
          </label>
          <textarea
            id="rv-feedback"
            rows={3}
            value={feedback}
            onChange={(e) => onFeedback(e.target.value)}
            placeholder="Tuỳ chọn khi duyệt; bắt buộc khi từ chối."
            className="w-full resize-y rounded-2xl border border-white/60 bg-white/80 px-3 py-2 text-base text-ink outline-none focus:border-accent"
          />
        </section>
      ) : null}

      {view.reviews.length > 0 ? (
        <section className={card} aria-labelledby="rv-history">
          <h2 id="rv-history" className={h2}>
            Lịch sử duyệt
          </h2>
          <ol className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
            {view.reviews.map((r) => (
              <li key={r.id}>
                <span className="font-semibold">{DECISION[r.decision] ?? r.decision}</span>
                <span className="text-ink-2">
                  {' '}
                  · {new Date(r.decidedAt).toLocaleString('vi-VN')}
                  {r.comments.length > 0 ? ` · ${r.comments.length} comment` : ''}
                </span>
                {r.feedback ? <p className="m-0 text-ink-2">{r.feedback}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </aside>
  );
}
