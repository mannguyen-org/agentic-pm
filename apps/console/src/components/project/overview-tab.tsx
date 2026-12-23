import { projectProgress, type TaskState } from '@agentic-pm/shared';
import type { ProjectDetailDto, TaskDto } from '@/api/generated/model';
import { KpiTile } from '@/components/ui/kpi-tile';
import { Meter } from '@/components/ui/meter';
import { phaseName } from '@/lib/project/project';
import { PilotMetrics } from './pilot-metrics';

export function overviewNumbers(project: ProjectDetailDto, tasks: TaskDto[]) {
  const current = tasks.filter((t) => t.phase === project.currentPhase);
  const progress = projectProgress({
    projectStatus: project.status,
    phases: project.phases.map((p) => ({ code: p.code, status: p.status })),
    currentPhaseTasks: current.map((t) => t.status as TaskState),
  });
  const count = (s: string[]) => current.filter((t) => s.includes(t.status)).length;
  return {
    progress,
    total: current.filter((t) => t.status !== 'rejected').length,
    approved: count(['approved']),
    running: count(['running']),
    review: count(['awaiting_review']),
    fix: count(['changes_requested', 'failed', 'blocked']),
  };
}

/** Tab Tổng quan: tiến độ, task phase hiện tại, ai đang làm gì. */
export function OverviewTab({ project, tasks }: { project: ProjectDetailDto; tasks: TaskDto[] }) {
  const n = overviewNumbers(project, tasks);
  const active = tasks.filter((t) => t.status === 'running' || t.status === 'queued');
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Chỉ số dự án" className="grid grid-cols-2 gap-3 desk:grid-cols-4">
        <KpiTile
          label="Tiến độ"
          value={`${n.progress}%`}
          note={`${project.currentPhase} · ${phaseName(project.currentPhase)}`}
        />
        <KpiTile label="Task phase hiện tại" value={`${n.approved}/${n.total}`} note="đã duyệt" />
        <KpiTile
          label="Đang chờ anh duyệt"
          value={String(n.review)}
          tone={n.review > 0 ? 'accent' : 'default'}
          note={n.review > 0 ? 'mở Review Inbox' : 'không có'}
          href="/inbox"
        />
        <KpiTile
          label="Cần sửa"
          value={String(n.fix)}
          tone={n.fix > 0 ? 'danger' : 'default'}
          note={`${n.running} đang chạy`}
        />
      </section>
      <Meter value={n.progress} label={`Tiến độ ${project.code}`} />
      <PilotMetrics projectId={project.id} />
      <section aria-labelledby="ov-active" className="glass rounded-[26px] p-5">
        <h2 id="ov-active" className="m-0 mb-2 text-lg font-bold">
          Agent đang làm
        </h2>
        {active.length === 0 ? (
          <p className="m-0 text-sm text-ink-2">Không có task nào đang chạy hoặc trong hàng đợi.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {active.map((t) => (
              <li
                key={t.id}
                className="flex justify-between gap-3 rounded-2xl bg-white/70 px-3.5 py-2.5"
              >
                <span className="font-semibold">{t.title}</span>
                <span className="text-ink-2">
                  {t.agentRole} · {t.status === 'running' ? 'đang chạy' : 'chờ chạy'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
