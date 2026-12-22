import Link from 'next/link';
import type { InboxDto } from '@/api/generated/model';
import { Badge } from '@/components/ui/chip';
import { phaseLabel, waitedFor } from '@/components/dashboard/format';
import { cn } from '@/lib/utils';

const PRIORITY: Record<string, string | undefined> = { critical: 'khẩn', high: 'cao' };

/** Danh sách chờ duyệt (UI-05): task mở màn duyệt, gate mở trang dự án để approve gate. */
export function InboxList({
  inbox,
  now,
  activeId,
}: {
  inbox: InboxDto;
  now: Date;
  activeId?: string;
}) {
  if (inbox.tasks.length + inbox.gates.length === 0) {
    return <p className="m-0 px-3 py-3 text-sm text-ink-2">Không có việc chờ anh duyệt.</p>;
  }
  return (
    <ul aria-label="Việc chờ duyệt" className="m-0 flex list-none flex-col gap-1 p-0">
      {inbox.tasks.map((t) => (
        <li key={t.id}>
          <Link
            href={`/inbox/${t.id}`}
            aria-current={t.id === activeId ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-2xl px-3 py-2.5 text-ink hover:bg-white/60',
              t.id === activeId && 'bg-white shadow-sm',
            )}
          >
            <Badge tone={t.agentRole === 'developer' ? 'blue' : 'purple'}>
              {t.agentRole === 'developer' ? 'PR' : 'DOC'}
            </Badge>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">{t.title}</span>
              <span className="text-xs text-ink-2">
                {t.projectCode} · {t.phase} · {t.agentRole}
                {t.attempt > 1 ? ` · lần ${t.attempt}` : ''}
                {PRIORITY[t.priority] ? ` · ${PRIORITY[t.priority]}` : ''}
              </span>
            </span>
            <span className="text-xs whitespace-nowrap text-ink-2">
              {waitedFor(t.waitingSince, now)}
            </span>
          </Link>
        </li>
      ))}
      {inbox.gates.map((g) => (
        <li key={g.id}>
          <Link
            href={`/projects/${g.projectId}`}
            className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-ink hover:bg-white/60"
          >
            <Badge tone="orange">{g.code}</Badge>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">Duyệt {phaseLabel(g.phase)}</span>
              <span className="text-xs text-ink-2">
                {g.projectCode} · gate {g.code} · mở dự án
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
