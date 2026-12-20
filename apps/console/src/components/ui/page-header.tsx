import Link from 'next/link';
import type { ReactNode } from 'react';

export type Crumb = { label: string; href: string };

/** Đầu trang kính: breadcrumb, tiêu đề, mô tả ngắn và tối đa vài nút hành động. */
export function PageHeader({
  title,
  subtitle,
  crumb,
  actions,
}: {
  title: string;
  subtitle?: string;
  crumb?: { parent: Crumb; current: string };
  actions?: ReactNode;
}) {
  return (
    <header className="glass flex min-h-[76px] flex-wrap items-center justify-between gap-3 rounded-[26px] py-3.5 pr-3.5 pl-6">
      <div className="flex min-w-0 flex-col gap-[3px]">
        {crumb ? (
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] text-ink-2">
            <Link href={crumb.parent.href} className="font-semibold">
              {crumb.parent.label}
            </Link>
            <span aria-hidden="true">›</span>
            <span aria-current="page">{crumb.current}</span>
          </nav>
        ) : null}
        <h1 className="m-0 text-[26px] font-bold tracking-[-0.02em]">{title}</h1>
        {subtitle ? <p className="m-0 text-[13px] text-ink-2">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}
