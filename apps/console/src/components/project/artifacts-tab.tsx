import type { ArtifactSummaryDto } from '@/api/generated/model';
import { Chip } from '@/components/ui/chip';
import { EmptyState } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { artifactTree } from '@/lib/project/project';

const TYPE: Record<string, string> = {
  doc: 'tài liệu',
  diagram: 'sơ đồ',
  mock: 'mock UI',
  report: 'báo cáo',
  test: 'test',
};

/** Tab Artifacts (3a): cây theo thư mục; viewer nội dung ở UI-05/UI-07. */
export function ArtifactsTab({ artifacts }: { artifacts: ArtifactSummaryDto[] }) {
  if (artifacts.length === 0) {
    return (
      <EmptyState title="Chưa có artifact">
        Agent sẽ lưu tài liệu, sơ đồ, mock vào đây khi chạy xong từng task.
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {artifactTree(artifacts).map((g) => (
        <section
          key={g.dir}
          aria-label={`Thư mục ${g.dir}`}
          className="glass flex flex-col gap-1.5 rounded-[22px] p-3"
        >
          <h3 className="m-0 px-1.5 font-mono text-[13px] font-semibold text-ink-2">{g.dir}</h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {g.items.map((a) => (
              <li
                key={a.id}
                className="flex items-center gap-3 rounded-2xl bg-white/75 px-3.5 py-2.5"
              >
                <Icon name="file" className="flex-none text-ink-2" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold">{a.name}</span>
                  <span className="truncate text-xs text-ink-2">
                    {TYPE[a.type] ?? a.type} · v{a.version}
                    {a.versions > 1 ? ` (${a.versions} version)` : ''}
                    {a.phase ? ` · ${a.phase}` : ''}
                    {a.taskTitle ? ` · ${a.taskTitle}` : ''}
                  </span>
                </div>
                {a.approved ? (
                  <Chip tone="green">đã duyệt</Chip>
                ) : (
                  <Chip tone="gray">chưa duyệt</Chip>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="m-0 text-[13px] text-ink-2">
        Xem nội dung và so sánh version có ở Màn hình duyệt (UI-05) và Artifact viewer (UI-07).
      </p>
    </div>
  );
}
