'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useProjectsControllerList } from '@/api/generated/projects/projects';
import type { ProjectListItemDto } from '@/api/generated/model';
import { formatPercent, formatUsd, phaseLabel, sumKnown } from '@/components/dashboard/format';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { Meter } from '@/components/ui/meter';
import { PageHeader } from '@/components/ui/page-header';
import {
  FILTERS,
  countByFilter,
  filterProjects,
  projectLook,
  projectNote,
  type ProjectFilter,
} from '@/lib/projects/list';
import { cn } from '@/lib/utils';

const isFilter = (v: string | null): v is ProjectFilter => FILTERS.some((f) => f.key === v);

function ProjectCard({ p }: { p: ProjectListItemDto }) {
  const look = projectLook(p);
  const note = projectNote(p);
  return (
    <li className="min-w-0">
      <Link
        href={`/projects/${p.id}`}
        className="glass flex h-full flex-col gap-3 rounded-3xl px-5 py-[18px] text-ink no-underline hover:bg-white/75"
      >
        <span className="flex items-start justify-between gap-2.5">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-bold tracking-[0.02em] text-ink-2">{p.code}</span>
            <span className="text-[17px] font-bold">{p.name}</span>
            <span className="text-xs text-ink-2">{p.customer?.name ?? 'Nội bộ'}</span>
          </span>
          <Chip tone={look.tone}>{look.label}</Chip>
        </span>
        <span className="text-sm">{phaseLabel(p.currentPhase)}</span>
        <span className="flex items-center gap-2.5">
          <Meter value={p.progress ?? 0} label={`Tiến độ ${p.code}`} className="flex-1" />
          <span className="text-xs font-semibold tabular-nums">{formatPercent(p.progress)}</span>
        </span>
        <span className="mt-auto flex justify-between gap-2.5 text-xs text-ink-2">
          <span
            className={cn(
              note &&
                (p.pendingGates ?? 0) + (p.pendingReviews ?? 0) > 0 &&
                'font-semibold text-accent-strong',
            )}
          >
            {note || '–'}
          </span>
          <span className="tabular-nums" title="Chi phí agent đã chạy">
            {formatUsd(p.costUsd)}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Trang danh sách dự án: thẻ theo mock Projects, lọc trạng thái, tìm theo mã/tên/khách. */
export function ProjectsScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const initial = params.get('filter');
  const [filter, setFilter] = useState<ProjectFilter>(isFilter(initial) ? initial : 'active');
  const [query, setQuery] = useState(params.get('q') ?? '');
  const list = useProjectsControllerList(undefined, {
    query: { refetchInterval: 30_000, refetchOnWindowFocus: true },
  });

  const items = useMemo(() => list.data ?? [], [list.data]);
  const counts = useMemo(() => countByFilter(items), [items]);
  const shown = useMemo(() => filterProjects(items, filter, query), [items, filter, query]);
  const cost = sumKnown(items.map((p) => p.costUsd));

  const sync = (next: { filter: ProjectFilter; q: string }) => {
    const qs = new URLSearchParams();
    if (next.filter !== 'active') qs.set('filter', next.filter);
    if (next.q) qs.set('q', next.q);
    const s = qs.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  return (
    <>
      <PageHeader
        title="Dự án"
        {...(list.data
          ? {
              subtitle: `${counts.active} đang chạy · ${counts.done} đã xong · chi phí agent ${formatUsd(cost)}`,
            }
          : {})}
        actions={
          <Button href="/projects/new" variant="primary" icon="plus">
            Tạo dự án
          </Button>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Lọc dự án"
          className="glass flex max-w-full gap-1 overflow-x-auto rounded-full p-1"
        >
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => {
                setFilter(f.key);
                sync({ filter: f.key, q: query });
              }}
              className={cn(
                'min-h-9 cursor-pointer rounded-full border-0 bg-transparent px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink',
                filter === f.key &&
                  'bg-white text-accent-strong shadow-[0_2px_8px_rgb(31_45_90/0.12)]',
              )}
            >
              {f.label}
              {f.key !== 'all' && list.data ? (
                <span className="ml-1.5 tabular-nums text-ink-2">{counts[f.key]}</span>
              ) : null}
            </button>
          ))}
        </div>
        <label className="glass flex min-h-11 w-full items-center gap-2 rounded-full px-4 sm:w-[280px]">
          <Icon name="search" size={16} className="text-ink-2" />
          <span className="sr-only">Tìm dự án</span>
          <input
            type="search"
            value={query}
            placeholder="Tìm theo mã, tên, khách"
            onChange={(e) => {
              setQuery(e.target.value);
              sync({ filter, q: e.target.value });
            }}
            className="w-full border-0 bg-transparent text-sm text-ink outline-none"
          />
        </label>
      </div>

      {list.isPending ? (
        <Skeleton rows={4} />
      ) : list.isError ? (
        <EmptyState
          kind="error"
          title="Không tải được danh sách dự án"
          action={<Button onClick={() => void list.refetch()}>Thử lại</Button>}
        >
          Kiểm tra kết nối rồi thử lại.
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState
          title="Chưa có dự án nào"
          action={
            <Button href="/projects/new" variant="primary" icon="plus">
              Tạo dự án
            </Button>
          }
        >
          Tạo dự án đầu tiên để agent bắt đầu từ P0 · Intake.
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState title="Không có dự án khớp bộ lọc">
          Đổi bộ lọc hoặc xoá từ khoá tìm kiếm.
        </EmptyState>
      ) : (
        <ul
          aria-label="Danh sách dự án"
          className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4 p-0"
        >
          {shown.map((p) => (
            <ProjectCard key={p.id} p={p} />
          ))}
        </ul>
      )}
    </>
  );
}
