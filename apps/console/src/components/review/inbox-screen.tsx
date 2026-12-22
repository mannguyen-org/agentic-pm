'use client';

import { useEffect, useState } from 'react';
import { useReviewsControllerInbox } from '@/api/generated/reviews/reviews';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Toast } from '@/components/ui/toast';
import { InboxList } from './inbox-list';

/** UI-05 · Review Inbox: task chờ duyệt (mở màn duyệt) và gate chờ approve (mở dự án). */
export function InboxScreen() {
  const inbox = useReviewsControllerInbox(undefined, {
    query: { refetchInterval: 30_000, refetchOnWindowFocus: true },
  });
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const d = url.searchParams.get('done');
    if (!d) return;
    setDone(d);
    window.history.replaceState(null, '', url.pathname);
    const t = setTimeout(() => setDone(null), 6000);
    return () => clearTimeout(t);
  }, []);

  const count = inbox.data ? inbox.data.tasks.length + inbox.data.gates.length : null;
  return (
    <>
      <PageHeader
        title="Review Inbox"
        subtitle={count === null ? 'Việc agent đang chờ anh quyết định' : `${count} việc chờ duyệt`}
      />
      {done ? <Toast text={`${done}. Không còn việc nào khác chờ duyệt.`} /> : null}
      {inbox.isPending ? (
        <Skeleton rows={5} />
      ) : inbox.isError || !inbox.data ? (
        <EmptyState
          kind="error"
          title="Không tải được Inbox"
          action={
            <Button variant="primary" onClick={() => void inbox.refetch()}>
              Thử lại ngay
            </Button>
          }
        >
          API chưa trả lời. Trang tự thử lại.
        </EmptyState>
      ) : (
        <section className="glass rounded-[26px] p-2">
          <InboxList inbox={inbox.data} now={new Date()} />
        </section>
      )}
    </>
  );
}
