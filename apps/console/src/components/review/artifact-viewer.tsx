'use client';

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ArtifactContentDto } from '@/api/generated/model';
import { Button } from '@/components/ui/button';
import { markdownBlocks, viewerKind, type DraftComment, type MdBlock } from '@/lib/review/review';
import { MermaidBlock } from './mermaid-block';

const UNAVAILABLE: Record<string, string> = {
  missing: 'Chưa có nội dung trong kho file (runner chưa tải lên hoặc đã bị xoá).',
  too_large: 'File lớn hơn 1 MB, tải về để xem.',
  binary: 'File không phải văn bản. Xem ở UI-07 (gallery, preview).',
};

const lines = (b: { from: number; to: number }) =>
  b.from === b.to ? `dòng ${b.from}` : `dòng ${b.from}–${b.to}`;

function blocksOf(content: string, path: string): MdBlock[] {
  const kind = viewerKind(path);
  if (kind === 'markdown') return markdownBlocks(content);
  const all = content.replace(/\r\n?/g, '\n').split('\n');
  if (kind === 'mermaid') {
    return [{ from: 1, to: Math.max(1, all.length), text: content, mermaid: true }];
  }
  return all.flatMap((text, i) =>
    text.trim() ? [{ from: i + 1, to: i + 1, text, mermaid: false }] : [],
  );
}

function fenceBody(text: string): string {
  return text.split('\n').slice(1, -1).join('\n');
}

function BlockBody({ block, path }: { block: MdBlock; path: string }) {
  const kind = viewerKind(path);
  if (block.mermaid) {
    return <MermaidBlock code={kind === 'mermaid' ? block.text : fenceBody(block.text)} />;
  }
  if (kind === 'markdown') {
    return (
      <div className="md-body">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
      </div>
    );
  }
  return <pre className="m-0 font-mono text-[12.5px] whitespace-pre-wrap">{block.text}</pre>;
}

/**
 * Viewer artifact có comment theo dòng (5a): mỗi đoạn có nút "+" ở lề để gắn comment vào đúng
 * khoảng dòng nguồn; comment nháp hiện ngay dưới đoạn và chỉ gửi khi anh quyết định.
 */
export function ArtifactViewer({
  artifactId,
  content,
  drafts,
  canComment,
  onAdd,
  onRemove,
}: {
  artifactId: string;
  content: ArtifactContentDto;
  drafts: readonly DraftComment[];
  canComment: boolean;
  onAdd: (c: DraftComment) => void;
  onRemove: (c: DraftComment) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [text, setText] = useState('');

  if (content.content === null) {
    return (
      <p className="m-0 rounded-2xl bg-white/70 px-4 py-3 text-sm text-ink-2">
        {UNAVAILABLE[content.unavailable ?? 'missing']}
      </p>
    );
  }
  const blocks = blocksOf(content.content, content.path);
  if (blocks.length === 0) return <p className="m-0 text-sm text-ink-2">File trống.</p>;

  return (
    <ol aria-label={`Nội dung ${content.path}`} className="m-0 flex list-none flex-col gap-1 p-0">
      {blocks.map((b) => {
        const mine = drafts.filter((d) => d.from === b.from && d.to === b.to);
        return (
          <li key={b.from} className="group grid grid-cols-[2.25rem_1fr] gap-2">
            <div className="flex flex-col items-end pt-1">
              <span className="text-[11px] text-ink-2 tabular-nums" aria-hidden="true">
                {b.from}
              </span>
              {canComment ? (
                <button
                  type="button"
                  aria-label={`Comment ${lines(b)}`}
                  onClick={() => {
                    setOpen(b.from);
                    setText('');
                  }}
                  className="mt-0.5 flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-white/80 text-base leading-none font-bold text-accent opacity-60 shadow-sm group-hover:opacity-100 focus:opacity-100"
                >
                  +
                </button>
              ) : null}
            </div>
            <div className="min-w-0 rounded-xl px-2 py-1 group-hover:bg-white/40">
              <BlockBody block={b} path={content.path} />
              {mine.map((d, i) => (
                <div
                  key={i}
                  className="mt-2 flex items-start gap-2 rounded-2xl bg-tone-blue-bg px-3 py-2 text-sm"
                >
                  <span className="flex-1">
                    <span className="block text-xs font-semibold text-tone-blue-fg">
                      Comment {lines(d)} · chưa gửi
                    </span>
                    {d.body}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => onRemove(d)}
                    aria-label={`Bỏ comment ${lines(d)}`}
                  >
                    Bỏ
                  </Button>
                </div>
              ))}
              {open === b.from ? (
                <form
                  className="mt-2 flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!text.trim()) return;
                    onAdd({ artifactId, from: b.from, to: b.to, quote: b.text, body: text });
                    setOpen(null);
                  }}
                >
                  <label className="flex flex-col gap-1 text-sm font-semibold">
                    Comment cho {lines(b)}
                    <textarea
                      rows={2}
                      autoFocus
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      className="w-full resize-y rounded-2xl border border-white/60 bg-white/85 px-3 py-2 text-base font-normal text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" type="button" onClick={() => setOpen(null)}>
                      Huỷ
                    </Button>
                    <Button size="sm" variant="tinted" type="submit" disabled={!text.trim()}>
                      Thêm comment
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
