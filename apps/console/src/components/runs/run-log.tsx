'use client';

import { useEffect, useRef, useState } from 'react';
import { apiStream } from '@/api/fetcher';
import { runsControllerList } from '@/api/generated/runs/runs';
import type { RunListItemDto } from '@/api/generated/model';
import { formatUsd } from '@/components/dashboard/format';
import { followRunLog, type LogEvent, type StreamState } from '@/lib/runs/runs';
import { cn } from '@/lib/utils';

/** Giữ tối đa chừng này dòng trên màn hình; log đầy đủ ở RUN-04. */
const MAX_LINES = 5000;

const KIND_COLOR: Record<string, string> = {
  error: 'text-[#ff8a80]',
  result: 'text-[#7ee2a0]',
  tool_use: 'text-[#8ab4ff]',
  tool_result: 'text-[#b9bbc6]',
  init: 'text-[#b9bbc6]',
  info: 'text-[#b9bbc6]',
};

const STATE = {
  connecting: { dot: 'bg-[#8e8e93]', text: 'đang kết nối…' },
  live: { dot: 'bg-[#30d158] shadow-[0_0_0_4px_rgba(48,209,88,.25)]', text: 'realtime' },
  reconnecting: { dot: 'bg-[#ff9f0a]', text: 'mất kết nối, đang nối lại…' },
  ended: { dot: 'bg-[#8e8e93]', text: 'run đã kết thúc' },
  stored: { dot: 'bg-[#8e8e93]', text: 'log đã lưu (chưa bật realtime)' },
  error: { dot: 'bg-[#ff453a]', text: 'không mở được log' },
} as const;
type ViewState = keyof typeof STATE;

const hhmmss = (iso: string) =>
  new Date(iso).toLocaleTimeString('vi-VN', { hour12: false, timeZone: 'Asia/Ho_Chi_Minh' });

/** Khung log tối (mock Runs): SSE qua fetch có Bearer (2a), tự nối lại, tự cuộn khi đang ở đáy. */
export function RunLog({
  run,
  onEnded,
  className,
}: {
  run: RunListItemDto;
  onEnded?: () => void;
  className?: string;
}) {
  const [lines, setLines] = useState<LogEvent[]>([]);
  const [state, setState] = useState<ViewState>('connecting');
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  useEffect(() => {
    const ctrl = new AbortController();
    setLines([]);
    setState('connecting');
    stick.current = true;
    const push = (e: LogEvent) =>
      setLines((ls) => (ls.length >= MAX_LINES ? [...ls.slice(1), e] : [...ls, e]));
    void followRunLog({
      signal: ctrl.signal,
      open: (after) =>
        apiStream(`/runs/${run.id}/stream${after !== null ? `?after=${after}` : ''}`, {
          headers: { accept: 'text/event-stream' },
          signal: ctrl.signal,
        }),
      onEvent: push,
      onState: (s: StreamState) => setState(s),
      onEnd: () => ended.current?.(),
      onError: (status) => {
        if (status !== 503) {
          setState('error');
          return;
        }
        // Chưa bật Redis: không có realtime, hiện log đã lưu.
        void runsControllerList(run.id)
          .then((evs) => {
            if (ctrl.signal.aborted) return;
            setLines(evs.slice(-MAX_LINES));
            setState('stored');
          })
          .catch(() => setState('error'));
      },
    });
    return () => ctrl.abort();
  }, [run.id]);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const look = STATE[state];
  return (
    <section
      aria-label={`Log của run ${run.task.title}`}
      className={cn(
        'flex min-h-0 flex-col gap-3 rounded-[26px] border border-white/20 bg-[rgb(22_24_34/0.86)] px-5 py-4 text-[#e8e9ef] shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_14px_40px_rgba(20,24,40,.25)] backdrop-blur-xl',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="m-0 flex min-w-0 items-center gap-2.5 text-[15px] font-bold">
          <span className={cn('size-2 flex-none rounded-full', look.dot)} aria-hidden="true" />
          <span className="truncate">
            {run.project.code} · {run.task.title}
          </span>
        </h2>
        <span className="text-xs text-[#b9bbc6]">
          <span role="status">{look.text}</span> ·{' '}
          {Math.round((run.tokensIn + run.tokensOut) / 1000)}k token · {formatUsd(run.costUsd)}
        </span>
      </div>
      <div
        ref={box}
        role="log"
        aria-label="Dòng log"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="max-h-[420px] min-h-[160px] flex-1 overflow-y-auto font-mono text-[13px] leading-[1.75] [overflow-wrap:anywhere] outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      >
        {lines.length === 0 ? (
          <p className="m-0 text-[#b9bbc6]">
            {state === 'error'
              ? 'Không mở được log. Kiểm tra mạng rồi chọn lại run.'
              : 'Chưa có dòng log nào.'}
          </p>
        ) : (
          lines.map((l) => (
            <div key={l.seq} className={cn('whitespace-pre-wrap', KIND_COLOR[l.kind])}>
              <span className="text-[#8e8e93]">[{hhmmss(l.at)}]</span> {l.text}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
