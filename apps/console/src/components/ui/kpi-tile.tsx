import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Meter } from './meter';

const VALUE_TONE = {
  default: 'text-ink',
  accent: 'text-accent-strong',
  danger: 'text-tone-red-fg',
} as const;

/** Ô chỉ số trên Dashboard: nhãn, con số lớn, ghi chú; có link thì cả ô bấm được. */
export function KpiTile({
  label,
  value,
  note,
  tone = 'default',
  href,
  progress,
}: {
  label: string;
  value: string;
  note: string;
  tone?: keyof typeof VALUE_TONE;
  href?: string;
  progress?: number;
}) {
  const body = (
    <>
      <span className="text-[13px] font-semibold text-ink-2">{label}</span>
      <span
        className={cn('text-[34px] leading-tight font-bold tracking-[-0.03em]', VALUE_TONE[tone])}
      >
        {value}
      </span>
      {progress !== undefined ? <Meter value={progress} label={label} /> : null}
      <span className="text-[13px] text-ink-2">{note}</span>
    </>
  );
  const cls =
    'glass flex h-full flex-col gap-1 rounded-[22px] px-[18px] py-4 text-ink no-underline';
  return href ? (
    <Link href={href} className={cn(cls, 'transition-colors hover:bg-white/75')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
