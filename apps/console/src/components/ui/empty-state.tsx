import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from './icon';

const LOOK: Record<
  'empty' | 'error' | 'offline',
  { icon: IconName; cls: string; role: 'status' | 'alert' }
> = {
  empty: { icon: 'inbox', cls: 'bg-tone-green-bg text-tone-green-fg', role: 'status' },
  error: { icon: 'alert', cls: 'bg-tone-red-bg text-tone-red-fg', role: 'alert' },
  offline: { icon: 'wifi', cls: 'bg-tone-orange-bg text-tone-orange-fg', role: 'alert' },
};

/** Trạng thái rỗng / lỗi / mất kết nối dùng chung cho mọi danh sách. */
export function EmptyState({
  kind = 'empty',
  title,
  children,
  action,
}: {
  kind?: keyof typeof LOOK;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const look = LOOK[kind];
  return (
    <div
      role={look.role}
      className="glass flex flex-col items-center gap-3 rounded-[26px] px-7 py-9 text-center"
    >
      <span className={cn('flex size-[60px] items-center justify-center rounded-[20px]', look.cls)}>
        <Icon name={look.icon} size={28} />
      </span>
      <h3 className="m-0 text-lg font-bold">{title}</h3>
      {children ? <p className="m-0 max-w-[360px] text-sm/normal text-ink-2">{children}</p> : null}
      {action}
    </div>
  );
}

/** Khung chờ khi đang tải danh sách. */
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Đang tải"
      className="glass flex flex-col gap-3.5 rounded-3xl px-5 py-[18px]"
    >
      <div className="h-[18px] w-2/5 animate-pulse rounded-lg bg-[rgb(60_60_67/0.12)]" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="h-7 w-10 animate-pulse rounded-[10px] bg-[rgb(60_60_67/0.12)]" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3 w-3/4 animate-pulse rounded-lg bg-[rgb(60_60_67/0.12)]" />
            <div className="h-2.5 w-1/3 animate-pulse rounded-lg bg-[rgb(60_60_67/0.12)]" />
          </div>
        </div>
      ))}
    </div>
  );
}
