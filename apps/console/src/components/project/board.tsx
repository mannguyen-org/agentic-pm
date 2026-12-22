import { PHASE_CODES } from '@agentic-pm/shared';
import { Chip } from '@/components/ui/chip';
import { boardColumns, phaseName, type BoardTask } from '@/lib/project/project';

const ROLE: Record<string, string> = {
  analyst: 'Analyst',
  ba: 'BA',
  architect: 'Architect',
  designer: 'Designer',
  developer: 'Developer',
  reviewer: 'Reviewer',
  tester: 'Tester',
  security: 'Security',
  sre: 'SRE',
  release: 'Release',
  reporter: 'Reporter',
};

/** Tab Board (2a): 5 cột, lọc theo phase (mặc định phase hiện tại). */
export function Board({
  tasks,
  phase,
  onPhase,
}: {
  tasks: BoardTask[];
  phase: string | null;
  onPhase: (p: string | null) => void;
}) {
  const cols = boardColumns(tasks, phase);
  return (
    <section aria-label="Board" className="flex flex-col gap-3">
      <label className="flex items-center gap-2 self-start text-sm font-semibold">
        Phase
        <select
          value={phase ?? 'all'}
          onChange={(e) => onPhase(e.target.value === 'all' ? null : e.target.value)}
          className="min-h-10 rounded-full border border-white/60 bg-white/75 px-3 text-sm"
        >
          <option value="all">Tất cả</option>
          {PHASE_CODES.map((p) => (
            <option key={p} value={p}>
              {p} · {phaseName(p)}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 md:grid-cols-5">
        {cols.map((c) => (
          <section
            key={c.key}
            aria-label={`${c.title} (${c.tasks.length})`}
            className="glass flex min-w-0 flex-col gap-2 rounded-[22px] p-2.5"
          >
            <h3 className="m-0 flex items-center justify-between px-1.5 pt-1 text-sm font-bold">
              {c.title}
              <span className="text-xs font-semibold text-ink-2">{c.tasks.length}</span>
            </h3>
            {c.tasks.length === 0 ? (
              <p className="m-0 px-1.5 pb-2 text-xs text-ink-2">Trống</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {c.tasks.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-col gap-1 rounded-2xl bg-white/80 px-3 py-2.5"
                  >
                    <span className="text-sm font-semibold">{t.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
                      {t.phase} · {ROLE[t.agentRole] ?? t.agentRole}
                      {t.attempt > 1 ? ` · lần ${t.attempt}` : ''}
                      {t.priority === 'critical' || t.priority === 'high' ? (
                        <Chip tone="orange">{t.priority === 'critical' ? 'khẩn' : 'cao'}</Chip>
                      ) : null}
                      {t.chip ? <Chip tone={t.chip.tone}>{t.chip.text}</Chip> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
