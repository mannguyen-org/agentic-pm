'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/api/fetcher';
import { useArtifactsControllerContent } from '@/api/generated/artifacts/artifacts';
import { useGatesControllerSetChecklistItem } from '@/api/generated/gates/gates';
import {
  getReviewsControllerInboxQueryKey,
  useReviewsControllerDiff,
  useReviewsControllerInbox,
  useReviewsControllerView,
} from '@/api/generated/reviews/reviews';
import {
  useTasksControllerApprove,
  useTasksControllerReject,
  useTasksControllerRequestChanges,
} from '@/api/generated/tasks/tasks';
import type { ReviewDecisionDto } from '@/api/generated/model';
import { phaseLabel } from '@/components/dashboard/format';
import { ArtifactViewer } from '@/components/review/artifact-viewer';
import { DecisionDialog } from '@/components/review/decision-dialog';
import { DiffView } from '@/components/review/diff-view';
import { InboxList } from '@/components/review/inbox-list';
import { ReviewAside } from '@/components/review/review-aside';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Toast } from '@/components/ui/toast';
import { buildDecision, type Decision, type DraftComment } from '@/lib/review/review';
import { errorText } from '@/lib/wizard/submit';
import { cn } from '@/lib/utils';

const DONE_TEXT: Record<Decision, string> = {
  approve: 'Đã duyệt',
  changes: 'Đã gửi yêu cầu sửa',
  reject: 'Đã từ chối',
};

function decisionErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) {
    return 'Task không còn chờ duyệt. Tải lại để xem trạng thái mới.';
  }
  return errorText(e);
}

const sameAnchor = (a: DraftComment, b: DraftComment) =>
  a.artifactId === b.artifactId && a.from === b.from && a.to === b.to;

/** UI-05 · Màn hình duyệt: Inbox → task (1 click) → Duyệt (2 click). */
export default function ReviewPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const view = useReviewsControllerView(taskId);
  const inbox = useReviewsControllerInbox(undefined);

  const [tab, setTab] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [drafts, setDrafts] = useState<DraftComment[]>([]);
  const [dialog, setDialog] = useState<'changes' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const artifacts = view.data?.artifacts ?? [];
  const firstTab = artifacts[0]?.id ?? 'diff';
  const active = tab ?? firstTab;
  const content = useArtifactsControllerContent(active, {
    query: { enabled: active !== 'diff' && artifacts.some((a) => a.id === active) },
  });
  const diff = useReviewsControllerDiff(taskId, { query: { enabled: active === 'diff' } });

  useEffect(() => {
    setTab(null);
    setFeedback('');
    setDrafts([]);
    setDialog(null);
    setError(null);
  }, [taskId]);

  const finish = (kind: Decision) => {
    const next = inbox.data?.tasks.find((t) => t.id !== taskId);
    void qc.invalidateQueries({ queryKey: getReviewsControllerInboxQueryKey() });
    const done = encodeURIComponent(DONE_TEXT[kind]);
    router.push(next ? `/inbox/${next.id}?done=${done}` : `/inbox?done=${done}`);
  };
  const opts = (kind: Decision) => ({
    mutation: {
      onSuccess: () => finish(kind),
      onError: (e: unknown) => {
        setError(decisionErrorText(e));
        void view.refetch();
      },
    },
  });
  const approve = useTasksControllerApprove(opts('approve'));
  const changes = useTasksControllerRequestChanges(opts('changes'));
  const reject = useTasksControllerReject(opts('reject'));
  const busy = approve.isPending || changes.isPending || reject.isPending;
  const tick = useGatesControllerSetChecklistItem({
    mutation: {
      onError: (e) => setError(errorText(e)),
      onSettled: () => void view.refetch(),
    },
  });

  const decide = (kind: Decision, fb: string) => {
    setError(null);
    const data: ReviewDecisionDto = buildDecision(fb, drafts);
    if (kind === 'approve') approve.mutate({ id: taskId, data });
    else if (kind === 'changes') changes.mutate({ id: taskId, data });
    else reject.mutate({ id: taskId, data });
  };

  if (view.isPending) return <Skeleton rows={6} />;
  if (view.isError || !view.data) {
    const err: unknown = view.error;
    const notFound = err instanceof ApiError && (err.status === 404 || err.status === 400);
    return (
      <EmptyState
        kind="error"
        title={notFound ? 'Không có task này' : 'Không tải được task'}
        action={
          notFound ? (
            <Button href="/inbox" variant="primary">
              Về Review Inbox
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void view.refetch()}>
              Thử lại ngay
            </Button>
          )
        }
      >
        {notFound ? 'Task đã bị xoá hoặc đường dẫn sai.' : 'API chưa trả lời. Thử lại sau ít phút.'}
      </EmptyState>
    );
  }

  const v = view.data;
  const t = v.task;
  const canDecide = t.status === 'awaiting_review';
  const activeArtifact = artifacts.find((a) => a.id === active);
  const actionsFor = (size: 'sm' | 'md') => (
    <>
      <Button size={size} disabled={busy} onClick={() => setDialog('reject')}>
        Từ chối
      </Button>
      <Button size={size} disabled={busy} onClick={() => setDialog('changes')}>
        Yêu cầu sửa
      </Button>
      <Button
        size={size}
        variant="primary"
        icon="check"
        disabled={busy}
        onClick={() => decide('approve', feedback)}
      >
        {approve.isPending ? 'Đang duyệt…' : 'Duyệt & tiếp tục'}
      </Button>
    </>
  );

  return (
    <div className="flex flex-col gap-4 pb-20 md:pb-0">
      <DoneToast />
      <PageHeader
        title={t.title}
        subtitle={[
          `${v.project.code} · ${phaseLabel(t.phase)}`,
          `${t.agentRole} · ${t.skill}`,
          t.attempt > 1 ? `lần ${t.attempt}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        crumb={{ parent: { label: 'Review Inbox', href: '/inbox' }, current: v.project.code }}
        actions={
          canDecide ? (
            <div className="hidden items-center gap-2 md:flex">{actionsFor('md')}</div>
          ) : (
            <Chip tone="gray">không chờ duyệt</Chip>
          )
        }
      />

      {error ? <Toast tone="error" text={error} /> : null}

      <div className="grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        {inbox.data ? (
          <nav
            aria-label="Inbox"
            className="glass sticky top-4 hidden max-h-[calc(100vh-2rem)] overflow-y-auto rounded-[26px] p-2 lg:block"
          >
            <InboxList inbox={inbox.data} now={new Date()} activeId={taskId} />
          </nav>
        ) : (
          <div className="hidden lg:block" />
        )}
        <div className="grid min-w-0 items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className="glass flex min-w-0 flex-col gap-3 rounded-[26px] p-4">
            <div
              role="tablist"
              aria-label="Artifact của task"
              className="flex gap-1.5 overflow-x-auto"
            >
              {[
                ...artifacts.map((a) => ({ id: a.id, label: a.path })),
                { id: 'diff', label: 'Diff' },
              ].map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={active === x.id}
                  onClick={() => setTab(x.id)}
                  className={cn(
                    'min-h-10 flex-none cursor-pointer rounded-full border-0 px-4 text-sm font-semibold whitespace-nowrap',
                    active === x.id
                      ? 'bg-white text-ink shadow-sm'
                      : 'bg-transparent text-ink-2 hover:bg-white/60',
                  )}
                >
                  {x.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" aria-label={activeArtifact?.path ?? 'Diff'}>
              {active === 'diff' ? (
                diff.isPending ? (
                  <Skeleton rows={4} />
                ) : diff.isError || !diff.data ? (
                  <p className="m-0 text-sm text-ink-2">
                    Không tải được diff: {errorText(diff.error)}
                  </p>
                ) : (
                  <DiffView diff={diff.data} />
                )
              ) : content.isPending ? (
                <Skeleton rows={4} />
              ) : content.isError || !content.data ? (
                <p className="m-0 text-sm text-ink-2">
                  Không tải được nội dung: {errorText(content.error)}
                </p>
              ) : (
                <ArtifactViewer
                  artifactId={active}
                  content={content.data}
                  drafts={drafts.filter((d) => d.artifactId === active)}
                  canComment={canDecide}
                  onAdd={(c) => setDrafts((ds) => [...ds.filter((d) => !sameAnchor(d, c)), c])}
                  onRemove={(c) => setDrafts((ds) => ds.filter((d) => !sameAnchor(d, c)))}
                />
              )}
            </div>
          </section>

          <ReviewAside
            view={v}
            feedback={feedback}
            onFeedback={setFeedback}
            canDecide={canDecide}
            tickBusy={tick.isPending}
            onTick={(gateId, key, checked) => tick.mutate({ id: gateId, data: { key, checked } })}
          />
        </div>
      </div>

      {canDecide ? (
        <div
          aria-label="Quyết định"
          role="group"
          className="glass fixed inset-x-3.5 bottom-[calc(max(22px,env(safe-area-inset-bottom))+70px)] z-20 flex justify-between gap-1.5 rounded-full p-1.5 md:hidden"
        >
          {actionsFor('sm')}
        </div>
      ) : null}

      {dialog ? (
        <DecisionDialog
          kind={dialog}
          taskTitle={t.title}
          feedback={feedback}
          drafts={drafts}
          busy={busy}
          error={error}
          onSubmit={(fb) => decide(dialog, fb)}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

/** Toast sau khi chuyển sang task kế tiếp (`?done=`). */
function DoneToast() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const done = url.searchParams.get('done');
    if (!done) return;
    setText(done);
    url.searchParams.delete('done');
    window.history.replaceState(null, '', url.pathname + url.search);
    const t = setTimeout(() => setText(null), 6000);
    return () => clearTimeout(t);
  }, []);
  return text ? <Toast text={`${text}. Đây là việc tiếp theo.`} /> : null;
}
