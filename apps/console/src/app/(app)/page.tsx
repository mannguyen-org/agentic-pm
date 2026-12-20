'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError } from '@/api/fetcher';
import { useAuthControllerMe } from '@/api/generated/auth/auth';
import {
  getDashboardControllerGetQueryKey,
  useDashboardControllerGet,
} from '@/api/generated/dashboard/dashboard';
import { useQueueControllerDispatch } from '@/api/generated/queue/queue';
import { InboxPanel, KpiRow, ProjectsPanel, SchedulePanel } from '@/components/dashboard/sections';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Toast } from '@/components/ui/toast';

const REFRESH_MS = 30_000;

function greeting(d: Date): string {
  const h = Number(
    d.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }),
  );
  return h < 11 ? 'Chào buổi sáng' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

type Notice = { tone: 'success' | 'error' | 'info'; text: string };

function dispatchError(e: unknown): string {
  if (e instanceof ApiError && e.status === 503)
    return 'Chưa cấu hình hàng đợi (REDIS_URL), chưa giao được task.';
  if (e instanceof ApiError && e.status === 403) return 'Tài khoản không có quyền Run now.';
  return 'Run now lỗi. Thử lại sau ít phút.';
}

/** UI-02 · Dashboard: KPI, bảng dự án, Review Inbox rút gọn, lịch hôm nay, Run now. */
export default function DashboardPage() {
  const me = useAuthControllerMe();
  const queryClient = useQueryClient();
  const dash = useDashboardControllerGet({
    query: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true },
  });
  const [notice, setNotice] = useState<Notice | null>(null);
  const dispatch = useQueueControllerDispatch({
    mutation: {
      onSuccess: (r) =>
        setNotice(
          r.dispatched.length > 0
            ? { tone: 'success', text: `Đã giao ${r.dispatched.length} task cho agent.` }
            : { tone: 'info', text: 'Không có task nào sẵn sàng để chạy.' },
        ),
      onError: (e) => setNotice({ tone: 'error', text: dispatchError(e) }),
      onSettled: () =>
        void queryClient.invalidateQueries({ queryKey: getDashboardControllerGetQueryKey() }),
    },
  });

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const now = dash.data ? new Date(dash.data.generatedAt) : new Date();
  const name = me.data?.name;

  return (
    <>
      <PageHeader
        title={name ? `${greeting(now)}, ${name}` : 'Dashboard'}
        subtitle={now.toLocaleDateString('vi-VN', {
          weekday: 'long',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          timeZone: 'Asia/Ho_Chi_Minh',
        })}
        actions={
          <>
            <Button
              icon="play"
              onClick={() => dispatch.mutate()}
              disabled={dispatch.isPending}
              aria-label="Run now: giao ngay các task đã sẵn sàng"
            >
              {dispatch.isPending ? 'Đang giao…' : 'Run now'}
            </Button>
            <Button href="/projects/new" variant="primary" icon="plus">
              Tạo dự án
            </Button>
          </>
        }
      />

      {notice ? (
        <div className="fixed inset-x-4 bottom-24 z-20 flex justify-center md:bottom-6">
          <Toast tone={notice.tone} text={notice.text} />
        </div>
      ) : null}

      {dash.isPending ? <Skeleton rows={4} /> : null}
      {dash.isError && !dash.data ? (
        <EmptyState
          kind="error"
          title="Không tải được Dashboard"
          action={
            <Button variant="primary" onClick={() => void dash.refetch()}>
              Thử lại ngay
            </Button>
          }
        >
          API chưa trả lời. Console tự thử lại sau 30 giây.
        </EmptyState>
      ) : null}

      {dash.data ? (
        <>
          <KpiRow kpis={dash.data.kpis} />
          <div className="flex flex-wrap items-start gap-4">
            <ProjectsPanel projects={dash.data.projects} />
            <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-4">
              <InboxPanel inbox={dash.data.inbox} total={dash.data.kpis.pending.total} now={now} />
              <SchedulePanel schedule={dash.data.schedule} />
            </aside>
          </div>
        </>
      ) : null}
    </>
  );
}
