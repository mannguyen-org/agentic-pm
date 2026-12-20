import { cn } from '@/lib/utils';

/** Thanh tiến độ mảnh (0–100). Có role=progressbar để trình đọc màn hình đọc được %. */
export function Meter({
  value,
  label,
  className,
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
      className={cn('block h-1.5 rounded-full bg-[rgb(60_60_67/0.12)]', className)}
    >
      <span className="block h-1.5 rounded-full bg-accent" style={{ width: `${v}%` }} />
    </span>
  );
}
