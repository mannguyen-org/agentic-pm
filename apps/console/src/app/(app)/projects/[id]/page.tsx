'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useArtifactsControllerList } from '@/api/generated/artifacts/artifacts';
import {
  useGatesControllerApprove,
  useGatesControllerRequestChanges,
  useGatesControllerSetChecklistItem,
} from '@/api/generated/gates/gates';
import {
  useProjectsControllerGet,
  useProjectsControllerUpdate,
} from '@/api/generated/projects/projects';
import { useQuestionsControllerList } from '@/api/generated/questions/questions';
import { useRequirementsControllerList } from '@/api/generated/requirements/requirements';
import { useTasksControllerList, useTasksControllerStart } from '@/api/generated/tasks/tasks';
import { ApiError } from '@/api/fetcher';
import { ArtifactsTab } from '@/components/project/artifacts-tab';
import { Board } from '@/components/project/board';
import { GateDialog } from '@/components/project/gate-dialog';
import { OverviewTab } from '@/components/project/overview-tab';
import { RequirementsTab } from '@/components/project/requirements-tab';
import { PhaseStepper } from '@/components/project/stepper';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, Skeleton } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Toast } from '@/components/ui/toast';
import { reworkCandidates, stepperItems, type StepItem } from '@/lib/project/project';
import { errorText } from '@/lib/wizard/submit';
import { cn } from '@/lib/utils';

/** 1a: tự tải lại 10 giây, khi quay lại tab và ngay sau mỗi thao tác. */
const REFRESH_MS = 10_000;
const live = { query: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true } } as const;

const TABS = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'requirements', label: 'Yêu cầu & Q&A' },
  { key: 'board', label: 'Board' },
  { key: 'artifacts', label: 'Artifacts' },
  { key: 'deployments', label: 'Deployments', later: 'UI-09' },
  { key: 'security', label: 'Security', later: 'UI-08' },
  { key: 'costs', label: 'Chi phí', later: 'API-09' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

type Notice = { tone: 'success' | 'error' | 'info'; text: string };

const STATUS_CHIP = {
  active: { tone: 'green', text: 'đang chạy' },
  paused: { tone: 'gray', text: 'tạm dừng' },
  done: { tone: 'blue', text: 'đã xong' },
} as const;

function gateError(e: unknown): string {
  if (e instanceof ApiError && e.status === 409) {
    const body = e.body as { message?: string; details?: unknown } | null;
    return body?.message
      ? `${body.message}. Tải lại checklist rồi thử lại.`
      : 'Gate chưa đủ điều kiện approve.';
  }
  return errorText(e);
}

/** UI-04 · Chi tiết dự án. */
export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const project = useProjectsControllerGet(id, live);
  const tasks = useTasksControllerList(id, live);
  const files = useRequirementsControllerList(id, live);
  const questions = useQuestionsControllerList(id, undefined, live);
  const artifacts = useArtifactsControllerList(id, live);
  const refreshAll = () => {
    void project.refetch();
    void tasks.refetch();
    void files.refetch();
    void questions.refetch();
    void artifacts.refetch();
  };

  const [tab, setTab] = useState<TabKey>('overview');
  const [boardPhase, setBoardPhase] = useState<string | null | undefined>(undefined);
  const [gateCode, setGateCode] = useState<string | null>(null);
  const [gateErr, setGateErr] = useState<string | null>(null);
  const [confirmPause, setConfirmPause] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const update = useProjectsControllerUpdate({
    mutation: {
      onSuccess: (p) =>
        setNotice({
          tone: 'success',
          text: p.status === 'paused' ? 'Đã tạm dừng dự án.' : 'Dự án chạy tiếp.',
        }),
      onError: (e) => setNotice({ tone: 'error', text: errorText(e) }),
      onSettled: () => {
        setConfirmPause(false);
        refreshAll();
      },
    },
  });
  const start = useTasksControllerStart({
    mutation: {
      onSuccess: (r) =>
        setNotice(
          r.queued.length > 0
            ? { tone: 'success', text: `Đã đưa ${r.queued.length} task ${r.phase} vào hàng đợi.` }
            : { tone: 'info', text: 'Không có task nào sẵn sàng để chạy.' },
        ),
      onError: (e) => setNotice({ tone: 'error', text: errorText(e) }),
      onSettled: refreshAll,
    },
  });
  const tick = useGatesControllerSetChecklistItem({
    mutation: {
      onSuccess: () => setGateErr(null),
      onError: (e) => setGateErr(errorText(e)),
      onSettled: () => void project.refetch(),
    },
  });
  const approve = useGatesControllerApprove({
    mutation: {
      onSuccess: (g) => {
        setGateCode(null);
        setNotice({ tone: 'success', text: `Đã approve ${g.code}. Phase sau đã mở.` });
      },
      onError: (e) => setGateErr(gateError(e)),
      onSettled: refreshAll,
    },
  });

  const rework = useGatesControllerRequestChanges({
    mutation: {
      onSuccess: (g) => {
        setGateCode(null);
        setNotice({
          tone: 'success',
          text: `Đã yêu cầu làm lại ở ${g.code}. Bấm Run now để agent chạy task làm lại ngay.`,
        });
      },
      onError: (e) => setGateErr(errorText(e)),
      onSettled: refreshAll,
    },
  });

  if (project.isPending) return <Skeleton rows={5} />;
  if (project.isError || !project.data) {
    const err: unknown = project.error;
    const notFound = err instanceof ApiError && err.status === 404;
    return (
      <EmptyState
        kind="error"
        title={notFound ? 'Không có dự án này' : 'Không tải được dự án'}
        action={
          notFound ? (
            <Button href="/" variant="primary">
              Về Dashboard
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void project.refetch()}>
              Thử lại ngay
            </Button>
          )
        }
      >
        {notFound ? 'Dự án đã bị xoá hoặc đường dẫn sai.' : 'API chưa trả lời. Trang tự thử lại.'}
      </EmptyState>
    );
  }

  const p = project.data;
  const steps = stepperItems(p.phases, p.currentPhase);
  const openStep: StepItem | undefined = steps.find((s) => s.gate?.code === gateCode);
  const chip = STATUS_CHIP[p.status];
  const tokens =
    p.tokenBudget === null
      ? 'không giới hạn'
      : `${(p.tokenBudget / 1_000_000).toLocaleString('vi-VN')} triệu token`;
  const later = TABS.find((t) => t.key === tab && 'later' in t);

  return (
    <>
      <PageHeader
        title={`${p.code} · ${p.name}`}
        subtitle={[
          p.customer ? `Khách: ${p.customer.name}` : null,
          p.repoUrl ? `Repo: ${p.repoUrl.replace(/^https:\/\/github\.com\//, '')}` : 'Chưa có repo',
          `Ngân sách: ${tokens}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        crumb={{ parent: { label: 'Dự án', href: '/projects' }, current: p.code }}
        actions={
          <>
            <Chip tone={chip.tone}>{chip.text}</Chip>
            {p.status === 'active' ? (
              <Button
                icon="close"
                onClick={() => setConfirmPause(true)}
                disabled={update.isPending}
              >
                Tạm dừng
              </Button>
            ) : p.status === 'paused' ? (
              <Button
                icon="play"
                onClick={() => update.mutate({ id, data: { status: 'active' } })}
                disabled={update.isPending}
              >
                Chạy tiếp
              </Button>
            ) : null}
            <Button
              variant="primary"
              icon="play"
              disabled={p.status !== 'active' || start.isPending}
              onClick={() => start.mutate({ projectId: id })}
              aria-label={`Run now: đưa task sẵn sàng của ${p.currentPhase} vào hàng đợi`}
            >
              {start.isPending ? 'Đang giao…' : 'Run now'}
            </Button>
          </>
        }
      />

      <PhaseStepper
        items={steps}
        onGate={(s) => {
          setGateErr(null);
          setGateCode(s.gate?.code ?? null);
        }}
      />

      <div role="tablist" aria-label="Nội dung dự án" className="flex gap-1.5 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls="project-tabpanel"
            onClick={() => setTab(t.key)}
            className={cn(
              'min-h-10 flex-none cursor-pointer rounded-full border-0 px-4 text-sm font-semibold whitespace-nowrap',
              tab === t.key
                ? 'bg-white text-ink shadow-sm'
                : 'bg-transparent text-ink-2 hover:bg-white/60',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="project-tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' ? <OverviewTab project={p} tasks={tasks.data ?? []} /> : null}
        {tab === 'requirements' ? (
          <RequirementsTab
            projectId={id}
            files={files.data ?? []}
            questions={questions.data ?? []}
            onChanged={refreshAll}
          />
        ) : null}
        {tab === 'board' ? (
          <Board
            tasks={tasks.data ?? []}
            phase={boardPhase === undefined ? p.currentPhase : boardPhase}
            onPhase={setBoardPhase}
          />
        ) : null}
        {tab === 'artifacts' ? <ArtifactsTab artifacts={artifacts.data ?? []} /> : null}
        {later ? (
          <EmptyState title={`${later.label} đang được làm`}>
            Tab này có ở {'later' in later ? later.later : ''}.
          </EmptyState>
        ) : null}
      </div>

      {openStep ? (
        <GateDialog
          step={openStep}
          projectStatus={p.status}
          busy={approve.isPending || tick.isPending || rework.isPending}
          error={gateErr}
          onClose={() => setGateCode(null)}
          onToggle={(key, checked) =>
            openStep.gate && tick.mutate({ id: openStep.gate.id, data: { key, checked } })
          }
          onApprove={(feedback) =>
            openStep.gate &&
            approve.mutate({ id: openStep.gate.id, data: feedback ? { feedback } : {} })
          }
          reworkTasks={reworkCandidates(tasks.data ?? [], openStep.code)}
          onRequestChanges={(taskIds, feedback) =>
            openStep.gate && rework.mutate({ id: openStep.gate.id, data: { taskIds, feedback } })
          }
        />
      ) : null}

      {confirmPause ? (
        <Dialog
          title={`Tạm dừng ${p.code}?`}
          onClose={() => setConfirmPause(false)}
          footer={
            <>
              <Button onClick={() => setConfirmPause(false)}>Không</Button>
              <Button
                variant="danger"
                disabled={update.isPending}
                onClick={() => update.mutate({ id, data: { status: 'paused' } })}
              >
                Tạm dừng
              </Button>
            </>
          }
        >
          <p className="m-0 text-sm">
            Agent sẽ không nhận task mới của dự án này. Run đang chạy vẫn chạy nốt. Anh có thể chạy
            tiếp bất cứ lúc nào.
          </p>
        </Dialog>
      ) : null}

      {notice ? (
        <div className="fixed inset-x-4 bottom-24 z-20 flex justify-center md:bottom-6">
          <Toast tone={notice.tone} text={notice.text} />
        </div>
      ) : null}
    </>
  );
}
