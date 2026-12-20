import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import type { Tone } from '@/components/ui/tone';
import type {
  CreatedProjectLike,
  FileProgress,
  StartResultLike,
  UploadItem,
} from '@/lib/wizard/submit';

export const REPO_STATUS: Record<string, { tone: Tone; text: string }> = {
  created: { tone: 'green', text: 'Đã tạo repo GitHub' },
  adopted: { tone: 'green', text: 'Dùng lại repo đã sinh từ template' },
  exists: { tone: 'blue', text: 'Dự án đã có repo' },
  failed: { tone: 'red', text: 'Tạo repo lỗi, thử lại trong trang dự án' },
  skipped: { tone: 'gray', text: 'Chưa tạo repo' },
};

/** Màn kết quả sau khi tạo (6a). */
export function WizardResult({
  project,
  start,
  items,
  files,
}: {
  project: CreatedProjectLike;
  start: StartResultLike;
  items: UploadItem[];
  files: Record<string, FileProgress>;
}) {
  const repo = project.repoBootstrap;
  const rs = repo ? (REPO_STATUS[repo.status] ?? REPO_STATUS['skipped']) : REPO_STATUS['skipped'];
  const uploaded = items.filter((i) => files[i.id]?.state === 'done');
  const skipped = items.filter((i) => files[i.id]?.state === 'skipped');
  return (
    <section
      aria-labelledby="wizard-done"
      className="glass mx-auto flex w-full max-w-[720px] flex-col gap-5 rounded-[26px] px-5 py-7 md:px-8"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-12 flex-none items-center justify-center rounded-2xl bg-[#248a3d] text-white">
          <Icon name="check" size={26} />
        </span>
        <div>
          <h1 id="wizard-done" className="m-0 text-[22px] font-bold">
            Đã tạo dự án {project.code}
          </h1>
          <p className="m-0 text-sm text-ink-2">
            {start.queued.length > 0
              ? `P0 · Intake đã vào hàng đợi (${start.queued.length} task). Analyst sẽ bắt đầu ngay.`
              : 'P0 · Intake chưa có task nào sẵn sàng.'}
          </p>
        </div>
      </div>
      <dl className="m-0 flex flex-col gap-3 text-sm">
        <div className="flex flex-col gap-1">
          <dt className="text-ink-2">Repo</dt>
          <dd className="m-0 flex flex-col gap-1">
            <span>
              <Chip tone={rs?.tone ?? 'gray'}>{rs?.text}</Chip>
            </span>
            {repo?.error ? <span className="text-tone-red-fg">{repo.error}</span> : null}
            {(repo?.warnings ?? []).map((w) => (
              <span key={w} className="text-tone-orange-fg">
                {w}
              </span>
            ))}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-ink-2">Tài liệu yêu cầu</dt>
          <dd className="m-0 font-semibold">
            {uploaded.length > 0 ? uploaded.map((i) => i.file.name).join(', ') : 'Không có'}
            {skipped.length > 0 ? (
              <span className="block font-normal text-tone-orange-fg">
                Đã bỏ qua: {skipped.map((i) => i.file.name).join(', ')}
              </span>
            ) : null}
          </dd>
        </div>
        {start.waiting.length > 0 ? (
          <div className="flex flex-col gap-1">
            <dt className="text-ink-2">Đang chờ</dt>
            <dd className="m-0">{start.waiting.length} task chờ việc phụ thuộc xong.</dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap gap-2.5">
        <Button href="/" variant="primary">
          Về Dashboard
        </Button>
        <Button href={`/projects/${project.id}`}>Mở dự án</Button>
      </div>
    </section>
  );
}
