'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { decisionError, type DraftComment } from '@/lib/review/review';

const LOOK = {
  changes: {
    title: (t: string) => `Yêu cầu sửa “${t}”`,
    label: 'Cần sửa gì (bắt buộc nếu chưa có comment)',
    cta: 'Gửi yêu cầu sửa',
    busy: 'Đang gửi…',
    variant: 'primary',
  },
  reject: {
    title: (t: string) => `Từ chối “${t}”?`,
    label: 'Lý do từ chối (bắt buộc)',
    cta: 'Từ chối',
    busy: 'Đang từ chối…',
    variant: 'danger',
  },
} as const;

/** Yêu cầu sửa / Từ chối (6a): nhận xét + danh sách comment theo dòng sẽ gửi kèm. */
export function DecisionDialog({
  kind,
  taskTitle,
  feedback,
  drafts,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  kind: 'changes' | 'reject';
  taskTitle: string;
  feedback: string;
  drafts: readonly DraftComment[];
  busy: boolean;
  error: string | null;
  onSubmit: (feedback: string) => void;
  onClose: () => void;
}) {
  const look = LOOK[kind];
  const [text, setText] = useState(feedback);
  const [touched, setTouched] = useState(false);
  const invalid = decisionError(kind, text, drafts);
  const shown = error ?? (touched ? invalid : null);
  return (
    <Dialog
      title={look.title(taskTitle)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Huỷ</Button>
          <Button
            variant={look.variant}
            disabled={busy}
            onClick={() => {
              setTouched(true);
              if (!invalid) onSubmit(text);
            }}
          >
            {busy ? look.busy : look.cta}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label htmlFor="decision-feedback" className="text-sm font-semibold">
          {look.label}
        </label>
        <textarea
          id="decision-feedback"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={shown ? true : undefined}
          aria-describedby={shown ? 'decision-error' : undefined}
          className="w-full resize-y rounded-2xl border border-white/60 bg-white/80 px-3 py-2 text-base text-ink outline-none focus:border-accent"
        />
        {drafts.length > 0 ? (
          <div className="text-sm">
            <p className="m-0 font-semibold">Gửi kèm {drafts.length} comment theo dòng:</p>
            <ul className="m-0 mt-1 flex flex-col gap-0.5 pl-5 text-ink-2">
              {drafts.map((d) => (
                <li key={`${d.artifactId}:${d.from}-${d.to}`}>
                  Dòng {d.from === d.to ? d.from : `${d.from}–${d.to}`}: {d.body}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {shown ? (
          <p id="decision-error" role="alert" className="m-0 text-sm font-semibold text-[#d70015]">
            {shown}
          </p>
        ) : null}
        <p className="m-0 text-xs text-ink-2">
          Quyết định được ghi vào audit log; nhận xét được đưa vào prompt lần chạy sau.
        </p>
      </div>
    </Dialog>
  );
}
