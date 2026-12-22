import type { TaskDiffDto } from '@/api/generated/model';
import { parsePatch } from '@/lib/review/review';
import { cn } from '@/lib/utils';

const LINE: Record<string, string> = {
  hunk: 'bg-tone-blue-bg text-tone-blue-fg',
  add: 'bg-tone-green-bg',
  del: 'bg-tone-red-bg',
  ctx: '',
};
const SIGN: Record<string, string> = { add: '+', del: '−', ctx: ' ', hunk: '' };

/** Diff PR chỉ để xem (4a): mỗi file một khối, số dòng cũ/mới, dấu +/− kèm màu. */
export function DiffView({ diff }: { diff: TaskDiffDto }) {
  if (!diff.prUrl) return <p className="m-0 text-sm text-ink-2">Run này chưa mở PR.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm">
        <a href={diff.prUrl} target="_blank" rel="noreferrer" className="font-semibold">
          Mở PR trên GitHub
        </a>
        <span className="text-ink-2"> · {diff.files.length} file</span>
        {diff.truncated ? <span className="text-ink-2"> (chỉ hiện 300 file đầu)</span> : null}
      </p>
      {diff.files.map((f) => (
        <details key={f.path} open={diff.files.length <= 5} className="rounded-2xl bg-white/75">
          <summary className="cursor-pointer px-4 py-2.5 font-mono text-[13px] font-semibold">
            {f.path}{' '}
            <span className="font-sans font-normal text-ink-2">
              · +{f.additions} −{f.deletions}
            </span>
          </summary>
          {f.patch === null ? (
            <p className="m-0 px-4 pb-3 text-sm text-ink-2">File nhị phân hoặc diff quá lớn.</p>
          ) : (
            <table
              aria-label={`Diff ${f.path}`}
              className="w-full border-collapse font-mono text-[12.5px] leading-5"
            >
              <tbody>
                {parsePatch(f.patch).map((l, i) => (
                  <tr key={i} className={LINE[l.kind]}>
                    <td className="w-10 pr-2 text-right text-ink-2 select-none">{l.old ?? ''}</td>
                    <td className="w-10 pr-2 text-right text-ink-2 select-none">{l.new ?? ''}</td>
                    <td className={cn('px-2 break-all whitespace-pre-wrap')}>
                      <span aria-hidden="true">{SIGN[l.kind]}</span>
                      {l.kind === 'add' ? <span className="sr-only">thêm: </span> : null}
                      {l.kind === 'del' ? <span className="sr-only">xoá: </span> : null}
                      {l.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </details>
      ))}
    </div>
  );
}
