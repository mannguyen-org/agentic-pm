'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { gateView, type StepItem } from '@/lib/project/project';
import { cn } from '@/lib/utils';

/** Checklist gate (4a): PM tick mục tay; Approve chỉ bật khi đủ điều kiện. */
export function GateDialog({
  step,
  projectStatus,
  busy,
  error,
  onToggle,
  onApprove,
  onClose,
}: {
  step: StepItem;
  projectStatus: 'active' | 'paused' | 'done';
  busy: boolean;
  error: string | null;
  onToggle: (key: string, checked: boolean) => void;
  onApprove: (feedback: string) => void;
  onClose: () => void;
}) {
  const [feedback, setFeedback] = useState('');
  /** Tick hiện ngay, không đợi lần tải lại; lỗi thì bỏ để quay về số liệu server. */
  const [local, setLocal] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (error) setLocal({});
  }, [error]);
  if (!step.gate) return null;
  const gate = {
    ...step.gate,
    checklist: step.gate.checklist.map((i) =>
      i.key in local ? { ...i, checked: local[i.key] === true } : i,
    ),
  };
  const view = gateView(gate, step.phase.status, projectStatus);
  const decided = gate.status !== 'open';
  return (
    <Dialog
      title={`Gate ${gate.code} · ${gate.name}`}
      onClose={onClose}
      footer={
        decided ? (
          <Button onClick={onClose}>Đóng</Button>
        ) : (
          <>
            <Button onClick={onClose}>Để sau</Button>
            <Button
              variant="primary"
              icon="check"
              disabled={!view.ready || busy}
              onClick={() => onApprove(feedback.trim())}
            >
              {busy ? 'Đang duyệt…' : `Approve ${gate.code}`}
            </Button>
          </>
        )
      }
    >
      <p className="m-0 text-sm text-ink-2">
        Kết thúc {step.code} · {step.label}. Approve sẽ khoá phase này và mở phase sau.
      </p>
      <ul aria-label="Checklist" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {gate.checklist.map((i) => (
          <li key={i.key}>
            <label
              className={cn(
                'flex items-start gap-3 rounded-2xl bg-white/70 px-3.5 py-2.5 text-sm',
                i.auto || decided ? 'cursor-default' : 'cursor-pointer',
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[#0a6cff]"
                checked={i.checked}
                disabled={i.auto || decided || busy}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setLocal((l) => ({ ...l, [i.key]: checked }));
                  onToggle(i.key, checked);
                }}
              />
              <span className="flex-1">
                {i.item}
                {i.auto ? <span className="block text-xs text-ink-2">Hệ thống tự tick</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {!decided ? (
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Nhận xét (tuỳ chọn)
          <textarea
            rows={2}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="w-full resize-y rounded-2xl border border-white/60 bg-white/75 px-4 py-3 text-base font-normal text-ink outline-none focus:border-accent"
          />
        </label>
      ) : null}
      {view.reasons.length > 0 && !decided ? (
        <div
          role="status"
          className="rounded-2xl bg-tone-orange-bg px-4 py-3 text-sm text-tone-orange-fg"
        >
          <p className="m-0 font-semibold">Chưa approve được:</p>
          <ul className="m-0 pl-5">
            {view.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="m-0 rounded-2xl bg-tone-red-bg px-4 py-3 text-sm text-tone-red-fg"
        >
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
