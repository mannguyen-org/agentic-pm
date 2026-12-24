'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { gateView, reworkBlockers, type StepItem } from '@/lib/project/project';
import { cn } from '@/lib/utils';

/**
 * Checklist gate (4a): PM tick mục tay; Approve chỉ bật khi đủ điều kiện.
 * Yêu cầu làm lại: chọn task đã duyệt của phase + nhận xét → API sinh task làm lại, phase mở lại.
 */
export function GateDialog({
  step,
  projectStatus,
  busy,
  error,
  onToggle,
  onApprove,
  onRequestChanges,
  reworkTasks = [],
  onClose,
}: {
  step: StepItem;
  projectStatus: 'active' | 'paused' | 'done';
  busy: boolean;
  error: string | null;
  onToggle: (key: string, checked: boolean) => void;
  onApprove: (feedback: string) => void;
  onRequestChanges?: (taskIds: string[], feedback: string) => void;
  /** Task approved/rejected của phase (reworkCandidates). */
  reworkTasks?: ReadonlyArray<{ id: string; title: string; status: string }>;
  onClose: () => void;
}) {
  const [feedback, setFeedback] = useState('');
  const [rework, setRework] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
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
  const canRework = !decided && onRequestChanges !== undefined && reworkTasks.length > 0;
  const reworkReasons = reworkBlockers({
    gateStatus: gate.status,
    selected: picked.length,
    feedback,
  });
  return (
    <Dialog
      title={`Gate ${gate.code} · ${gate.name}`}
      onClose={onClose}
      footer={
        decided ? (
          <Button onClick={onClose}>Đóng</Button>
        ) : rework ? (
          <>
            <Button onClick={() => setRework(false)}>Quay lại</Button>
            <Button
              variant="primary"
              icon="retry"
              disabled={reworkReasons.length > 0 || busy}
              onClick={() => onRequestChanges?.(picked, feedback.trim())}
            >
              {busy ? 'Đang gửi…' : `Yêu cầu làm lại (${picked.length})`}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Để sau</Button>
            {canRework ? (
              <Button icon="retry" disabled={busy} onClick={() => setRework(true)}>
                Yêu cầu làm lại…
              </Button>
            ) : null}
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
      {rework ? (
        <>
          <p className="m-0 text-sm text-ink-2">
            Chọn task cần agent làm lại. Hệ thống tạo task mới “[{gate.code}] Làm lại: …” kèm nhận
            xét của anh và mở lại phase {step.code}.
          </p>
          <ul aria-label="Task cần làm lại" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {reworkTasks.map((t) => (
              <li key={t.id}>
                <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-white/70 px-3.5 py-2.5 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[#0a6cff]"
                    checked={picked.includes(t.id)}
                    disabled={busy}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setPicked((p) => (on ? [...p, t.id] : p.filter((x) => x !== t.id)));
                    }}
                  />
                  <span className="flex-1">
                    {t.title}
                    <span className="block text-xs text-ink-2">
                      {t.status === 'approved' ? 'đã duyệt' : 'đã loại'}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="m-0 text-sm text-ink-2">
          Kết thúc {step.code} · {step.label}. Approve sẽ khoá phase này và mở phase sau.
        </p>
      )}
      <ul
        hidden={rework}
        aria-label="Checklist"
        className="m-0 flex list-none flex-col gap-1.5 p-0"
      >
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
          {rework ? 'Nhận xét cho agent (bắt buộc)' : 'Nhận xét (tuỳ chọn)'}
          <textarea
            rows={2}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className="w-full resize-y rounded-2xl border border-white/60 bg-white/75 px-4 py-3 text-base font-normal text-ink outline-none focus:border-accent"
          />
        </label>
      ) : null}
      {rework && reworkReasons.length > 0 ? (
        <ul role="status" className="m-0 pl-5 text-sm text-ink-2">
          {reworkReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {view.reasons.length > 0 && !decided && !rework ? (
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
