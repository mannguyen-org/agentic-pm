'use client';

import { useAuthControllerMe } from '@/api/generated/auth/auth';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';

function greeting(d: Date): string {
  const h = d.getHours();
  return h < 11 ? 'Chào buổi sáng' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

/** Dashboard tạm của UI-01: chứng minh gọi API có type (GET /auth/me). Bản đầy đủ ở UI-02. */
export default function DashboardPage() {
  const me = useAuthControllerMe();
  const today = new Date();

  return (
    <>
      <PageHeader
        title={me.data ? `${greeting(today)}, ${me.data.name}` : 'Dashboard'}
        subtitle={today.toLocaleDateString('vi-VN', {
          weekday: 'long',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })}
        actions={
          <Button href="/projects/new" variant="primary" icon="plus">
            Tạo dự án
          </Button>
        }
      />
      {me.isPending ? <Skeleton rows={2} /> : null}
      {me.isError ? (
        <EmptyState
          kind="error"
          title="Không tải được thông tin tài khoản"
          action={
            <Button variant="primary" onClick={() => void me.refetch()}>
              Thử lại ngay
            </Button>
          }
        >
          API chưa trả lời. Console sẽ thử lại khi anh bấm nút.
        </EmptyState>
      ) : null}
      {me.data ? (
        <section
          className="glass flex flex-col gap-1 rounded-3xl px-5 py-[18px]"
          aria-label="Phiên đăng nhập"
        >
          <h2 className="m-0 text-[17px] font-bold">Đã đăng nhập</h2>
          <p className="m-0 text-sm text-ink-2">
            {me.data.name} · vai trò {me.data.role} · mã {me.data.id}
          </p>
          <p className="m-0 text-sm text-ink-2">
            Chỉ số, dự án và Review Inbox của Dashboard làm ở UI-02.
          </p>
        </section>
      ) : null}
    </>
  );
}
