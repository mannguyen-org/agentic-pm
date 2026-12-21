import { cn } from '@/lib/utils';
import type { StepItem } from '@/lib/project/project';

const GATE_LOOK: Record<string, { cls: string; text: string }> = {
  approved: { cls: 'bg-tone-green-bg text-tone-green-fg', text: 'đã duyệt' },
  rejected: { cls: 'bg-tone-red-bg text-tone-red-fg', text: 'từ chối' },
  waiting: { cls: 'bg-tone-orange-bg text-tone-orange-fg', text: 'chờ anh duyệt' },
  open: { cls: 'bg-tone-gray-bg text-tone-gray-fg', text: 'chưa tới' },
};

/** Stepper P0–P7, mỗi phase kèm nút gate; bấm gate để mở checklist. */
export function PhaseStepper({
  items,
  onGate,
}: {
  items: StepItem[];
  onGate: (item: StepItem) => void;
}) {
  return (
    <ol
      aria-label="Các phase"
      className="glass m-0 flex list-none gap-2 overflow-x-auto rounded-[26px] p-3"
    >
      {items.map((s) => (
        <li
          key={s.code}
          aria-current={s.state === 'current' ? 'step' : undefined}
          className={cn(
            'flex min-w-[112px] flex-1 flex-col gap-1.5 rounded-[18px] px-3 py-2.5',
            s.state === 'current' ? 'bg-white/85 shadow-sm' : 'bg-transparent',
          )}
        >
          <span
            className={cn(
              'block h-1.5 rounded-full',
              s.state === 'todo' ? 'bg-[rgb(60_60_67/0.12)]' : 'bg-accent',
            )}
          />
          <span
            className={cn(
              'text-[13px] font-semibold',
              s.state === 'todo' ? 'text-ink-2' : 'text-ink',
            )}
          >
            {s.code} · {s.label}
            {s.state === 'done' ? <span className="sr-only"> (xong)</span> : null}
          </span>
          {s.gate ? (
            <button
              type="button"
              onClick={() => onGate(s)}
              aria-label={`Gate ${s.gate.code} ${s.gate.name}: ${GATE_LOOK[s.gate.state]?.text ?? ''}`}
              className={cn(
                'self-start rounded-full border-0 px-2.5 py-[3px] text-xs font-bold cursor-pointer',
                GATE_LOOK[s.gate.state]?.cls,
              )}
            >
              {s.gate.code} · {GATE_LOOK[s.gate.state]?.text}
            </button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
