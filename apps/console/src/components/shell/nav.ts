import type { IconName } from '@/components/ui/icon';

export type NavItem = { href: string; label: string; short: string; icon: IconName; task: string };

/** Một nguồn cho sidebar (desktop), rail (tablet) và tab bar (phone). Theo sitemap, design mục 8. */
export const NAV: readonly NavItem[] = [
  { href: '/', label: 'Dashboard', short: 'Tổng quan', icon: 'dashboard', task: 'UI-02' },
  { href: '/projects', label: 'Dự án', short: 'Dự án', icon: 'projects', task: 'UI-04' },
  { href: '/inbox', label: 'Review Inbox', short: 'Duyệt', icon: 'inbox', task: 'UI-05' },
  { href: '/runs', label: 'Agent Runs', short: 'Runs', icon: 'runs', task: 'UI-06' },
  { href: '/agents', label: 'Agents & Skills', short: 'Agents', icon: 'agents', task: 'UI-10' },
  { href: '/schedules', label: 'Lịch chạy', short: 'Lịch', icon: 'schedules', task: 'UI-10' },
  { href: '/reports', label: 'Báo cáo', short: 'Báo cáo', icon: 'reports', task: 'UI-10' },
  { href: '/settings', label: 'Cài đặt', short: 'Cài đặt', icon: 'settings', task: 'UI-10' },
];

/** Tab bar trên phone chỉ có việc PM làm khi di chuyển (mock đã duyệt). */
export const PHONE_TABS = ['/', '/inbox', '/projects', '/runs'] as const;

export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
