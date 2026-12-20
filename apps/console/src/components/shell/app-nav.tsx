'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import { isActive, NAV, PHONE_TABS } from './nav';

type UserCardProps = { name: string; role: string; onLogout: () => void };

function Logo() {
  return (
    <span className="flex size-[34px] flex-none items-center justify-center rounded-[11px] bg-linear-to-b from-[#5aa9ff] to-[#0a6cff] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.6)]">
      <Icon name="logo" size={18} strokeWidth={2.2} />
    </span>
  );
}

function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="flex flex-none items-center justify-center rounded-full bg-linear-to-b from-[#d9622b] to-[#b8461a] text-[15px] font-bold text-white"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Desktop (≥ 1280px): sidebar kính nổi. */
export function Sidebar({
  name,
  role,
  onLogout,
  inboxCount,
}: UserCardProps & { inboxCount?: number }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Điều hướng chính"
      className="glass sticky top-4 hidden h-[calc(100vh-2rem)] w-62 flex-none flex-col gap-1 rounded-[28px] px-3 pt-[18px] pb-3 desk:flex"
    >
      <Link href="/" className="flex items-center gap-2.5 px-2.5 pt-1 pb-[18px] text-ink">
        <Logo />
        <span className="flex flex-col">
          <span className="text-base font-bold tracking-[-0.01em]">Agentic PM</span>
          <span className="text-xs text-ink-2">Studio Console</span>
        </span>
      </Link>
      {NAV.map((item) => {
        const on = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'flex min-h-11 items-center gap-3 rounded-[14px] px-3 text-sm font-medium text-ink hover:bg-white/70',
              on &&
                'bg-white/85 font-semibold text-tone-blue-fg shadow-[inset_0_1px_0_white,0_4px_14px_rgb(10_108_255/0.14)]',
            )}
          >
            <Icon name={item.icon} />
            <span className="flex-1">{item.label}</span>
            {item.href === '/inbox' && inboxCount ? (
              <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-accent px-[7px] text-xs font-bold text-white">
                {inboxCount}
              </span>
            ) : null}
          </Link>
        );
      })}
      <div className="flex-1" />
      <div className="flex items-center gap-2.5 rounded-[18px] border border-white/80 bg-white/55 p-2.5">
        <Avatar name={name} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{name}</span>
          <span className="text-xs text-tone-green-fg">{role}</span>
        </span>
        <button
          type="button"
          onClick={onLogout}
          aria-label="Đăng xuất"
          className="flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-tone-gray-fg hover:bg-white/70"
        >
          <Icon name="logout" size={18} />
        </button>
      </div>
    </nav>
  );
}

/** Tablet (768–1279px): rail icon. */
export function TabletRail({ name, onLogout }: UserCardProps) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Điều hướng chính"
      className="glass sticky top-4 hidden h-[calc(100vh-2rem)] w-[72px] flex-none flex-col items-center gap-1 rounded-[26px] px-2.5 py-3.5 md:flex desk:hidden"
    >
      <span className="mb-2.5">
        <Logo />
      </span>
      {NAV.map((item) => {
        const on = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-label={item.label}
            title={item.label}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'flex size-[52px] items-center justify-center rounded-2xl text-ink',
              on && 'bg-white/90 text-tone-blue-fg shadow-[0_4px_14px_rgb(10_108_255/0.16)]',
            )}
          >
            <Icon name={item.icon} size={22} />
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onLogout}
        aria-label={`Đăng xuất ${name}`}
        className="mt-auto cursor-pointer rounded-full border-0 bg-transparent p-0"
      >
        <Avatar name={name} size={40} />
      </button>
    </nav>
  );
}

/** Phone (< 768px): tab bar viên thuốc nổi ở đáy. */
export function PhoneTabBar() {
  const pathname = usePathname();
  const items = NAV.filter((n) => (PHONE_TABS as readonly string[]).includes(n.href));
  return (
    <nav
      aria-label="Điều hướng"
      className="fixed inset-x-3.5 bottom-[max(22px,env(safe-area-inset-bottom))] z-20 flex items-center gap-2.5 md:hidden"
    >
      <div className="glass flex flex-1 rounded-full p-1">
        {items.map((item) => {
          const on = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex min-h-[54px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold text-ink',
                on && 'bg-white/85 text-tone-blue-fg',
              )}
            >
              <Icon name={item.icon} size={22} />
              {item.short}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
