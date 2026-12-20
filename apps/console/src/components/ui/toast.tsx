import { cn } from '@/lib/utils';
import { Icon } from './icon';

const TONE = { success: 'bg-[#248a3d]', error: 'bg-[#d70015]', info: 'bg-accent' } as const;

/** Phản hồi sau thao tác ghi; nếu được thì kèm nút Hoàn tác. */
export function Toast({
  tone = 'success',
  text,
  action,
}: {
  tone?: keyof typeof TONE;
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="glass inline-flex max-w-full items-center gap-3 rounded-full py-2 pr-2 pl-3"
    >
      <span
        className={cn(
          'flex size-[30px] flex-none items-center justify-center rounded-full text-white',
          TONE[tone],
        )}
      >
        <Icon name={tone === 'error' ? 'alert' : 'check'} size={18} />
      </span>
      <span className="min-w-0 flex-1 text-sm font-semibold">{text}</span>
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="min-h-9 cursor-pointer rounded-full border-0 bg-tone-blue-bg px-3.5 text-[13px] font-bold whitespace-nowrap text-tone-blue-fg"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
