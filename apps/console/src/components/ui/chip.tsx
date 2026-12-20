import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { TONE_CLASS, type Tone } from './tone';

/** Nhãn trạng thái (đang chạy, chờ duyệt, failed…). */
export function Chip({
  tone = 'gray',
  className,
  children,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-block rounded-full px-2.5 py-[3px] text-xs font-semibold whitespace-nowrap',
        TONE_CLASS[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Thẻ loại việc trong Inbox: G3, PR, DOC. */
export function Badge({ tone = 'gray', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'flex h-7 w-10 flex-none items-center justify-center rounded-[10px] text-xs font-bold',
        TONE_CLASS[tone],
      )}
    >
      {children}
    </span>
  );
}
