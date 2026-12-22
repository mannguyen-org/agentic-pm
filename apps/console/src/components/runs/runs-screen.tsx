'use client';

import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/api/fetcher';
import { useProjectsControllerList } from '@/api/generated/projects/projects';
import {
  getRunsControllerListRunsQueryKey,
  useRunsControllerCancel,
  useRunsControllerListRuns,
} from '@/api/generated/runs/runs';
import { useTasksControllerTransition } from '@/api/generated/tasks/tasks';
import type { RunListItemDto, RunsControllerListRunsStatus } from '@/api/generated/model';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Toast } from '@/components/ui/toast';
import { useMediaQuery } from '@/lib/hooks/use-media-query';
import { retryEvent } from '@/lib/runs/runs';
import { errorText } from '@/lib/wizard/submit';
import { RunLog } from './run-log';
import { RunTable } from './run-table';

const STATUS: { value: '' | RunsControllerListRunsStatus; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'running', label: 'Đang chạy' },
  { value: 'success', label: 'Xong' },
  { value: 'error', label: 'Lỗi' },
  { value: 'cancelled', label: 'Đã huỷ' },
];
const PAGE = 50;
type Notice = { tone: 'success' | 'error'; text: string };

const selectCls =
  'min-h-10 border-0 bg-transparent text-sm font-semibold text-ink outline-none cursor-pointer';

/** UI-06 · Agent Runs: bảng run + log realtime của run đang chọn (`?run=`). */
export function RunsScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const qc = useQueryClient();
  /** Bộ lọc giữ ở state (URL chỉ là bản sao để chia sẻ link): đổi liền nhau không mất lần trước. */
  const [filters, setFilters] = useState(() => ({
    project: params.get('project') ?? '',
    status: params.get('status') ?? '',
    run: params.get('run') ?? '',
  }));
  const projectId = filters.project;
  const status = filters.status as '' | RunsControllerListRunsStatus;
  const selectedId = filters.run || null;
  const [limit, setLimit] = useState(PAGE);
  const [confirm, setConfirm] = useState<RunListItemDto | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(() => new Date());
  /** Chỉ mở một khung log (một kết nối SSE): dưới bảng từ 768px, toàn màn hình trên phone. */
  const wide = useMediaQuery('(min-width: 768px)');

  const query = {
    limit,
    ...(projectId ? { projectId } : {}),
    ...(status ? { status } : {}),
  };
  const runs = useRunsControllerListRuns(query, {
    query: { refetchInterval: 5000, refetchOnWindowFocus: true },
  });
  const projects = useProjectsControllerList(undefined);
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: getRunsControllerListRunsQueryKey() });

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const setParam = (key: keyof typeof filters, value: string | null) => {
    const next = { ...filters, [key]: value ?? '' };
    setFilters(next);
    if (key !== 'run') setLimit(PAGE);
    const qs = new URLSearchParams(
      Object.entries(next).filter((e): e is [string, string] => e[1] !== ''),
    ).toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const cancel = useRunsControllerCancel({
    mutation: {
      onSuccess: () =>
        setNotice({ tone: 'success', text: 'Đã gửi lệnh huỷ. Runner sẽ dừng trong giây lát.' }),
      onError: (e: unknown) =>
        setNotice({
          tone: 'error',
          text: e instanceof ApiError && e.status === 409 ? 'Run đã kết thúc.' : errorText(e),
        }),
      onSettled: () => {
        setConfirm(null);
        refresh();
      },
    },
  });
  const transition = useTasksControllerTransition({
    mutation: {
      onSuccess: () => setNotice({ tone: 'success', text: 'Đã đưa task vào hàng đợi chạy lại.' }),
      onError: (e: unknown) =>
        setNotice({
          tone: 'error',
          text:
            e instanceof ApiError && e.status === 409
              ? 'Chưa chạy lại được: task đã đổi trạng thái, hết lượt thử hoặc dự án đang tạm dừng.'
              : errorText(e),
        }),
      onSettled: refresh,
    },
  });
  const busy = cancel.isPending || transition.isPending;

  const list = runs.data?.runs ?? [];
  const selected = list.find((r) => r.id === selectedId) ?? null;
  const running = list.filter((r) => r.status === 'running').length;
  const failed = list.filter((r) =>
    ['failed', 'timeout', 'budget_exceeded'].includes(r.status),
  ).length;

  return (
    <>
      <PageHeader
        title="Agent Runs"
        subtitle={
          runs.data
            ? `${list.length} run · ${running} đang chạy · ${failed} lỗi`
            : 'Các lần agent chạy và log realtime'
        }
        actions={
          <div className="flex flex-wrap gap-2.5">
            <label className="glass flex min-h-11 items-center gap-1.5 rounded-full pr-1.5 pl-4 text-[13px] text-ink-2">
              Dự án
              <select
                aria-label="Dự án"
                className={selectCls}
                value={projectId}
                onChange={(e) => setParam('project', e.target.value || null)}
              >
                <option value="">Tất cả</option>
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </select>
            </label>
            <label className="glass flex min-h-11 items-center gap-1.5 rounded-full pr-1.5 pl-4 text-[13px] text-ink-2">
              Trạng thái
              <select
                aria-label="Trạng thái"
                className={selectCls}
                value={status}
                onChange={(e) => setParam('status', e.target.value || null)}
              >
                {STATUS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        }
      />

      {notice ? <Toast tone={notice.tone} text={notice.text} /> : null}

      {runs.isPending ? (
        <Skeleton rows={5} />
      ) : runs.isError || !runs.data ? (
        <EmptyState
          kind="error"
          title="Không tải được danh sách run"
          action={
            <Button variant="primary" onClick={() => void runs.refetch()}>
              Thử lại ngay
            </Button>
          }
        >
          API chưa trả lời. Trang tự thử lại.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState title="Chưa có run nào">
          {projectId || status ? 'Không có run khớp bộ lọc.' : 'Agent chưa chạy lần nào.'}
        </EmptyState>
      ) : (
        <section className="glass flex flex-col gap-2 rounded-[26px] p-2">
          <RunTable
            runs={list}
            selected={selectedId}
            now={now}
            busy={busy}
            onSelect={(r) => setParam('run', r.id === selectedId ? null : r.id)}
            onCancel={setConfirm}
            onRetry={(r) => {
              const event = retryEvent(r.task.status, r.status);
              if (event) transition.mutate({ id: r.task.id, data: { event } });
            }}
          />
          {runs.data.next && limit < 200 ? (
            <div className="flex justify-center p-2">
              <Button size="sm" onClick={() => setLimit((l) => Math.min(l + PAGE, 200))}>
                Tải thêm
              </Button>
            </div>
          ) : null}
        </section>
      )}

      {selected ? (
        wide ? (
          <RunLog run={selected} onEnded={refresh} />
        ) : (
          <div className="fixed inset-0 z-30 flex flex-col gap-3 bg-[rgb(28_28_30/0.35)] p-3 pt-[max(12px,env(safe-area-inset-top))]">
            <div className="flex justify-end">
              <Button size="sm" icon="close" onClick={() => setParam('run', null)}>
                Đóng log
              </Button>
            </div>
            <RunLog run={selected} onEnded={refresh} className="flex-1" />
          </div>
        )
      ) : selectedId && runs.data ? (
        <p className="m-0 text-sm text-ink-2">
          Run đang chọn không có trong danh sách (đổi bộ lọc?).
        </p>
      ) : null}

      {confirm ? (
        <Dialog
          title={`Huỷ run “${confirm.task.title}”?`}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>Để chạy tiếp</Button>
              <Button
                variant="danger"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate({ id: confirm.id })}
              >
                {cancel.isPending ? 'Đang huỷ…' : 'Huỷ run'}
              </Button>
            </>
          }
        >
          <p className="m-0 text-sm">
            Runner dừng Claude, task chuyển sang failed (cancelled) rồi bị chặn; anh có thể Chạy lại
            sau. Thao tác được ghi audit log.
          </p>
        </Dialog>
      ) : null}
    </>
  );
}
