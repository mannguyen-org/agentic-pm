'use client';

import { useState } from 'react';
import type {
  CreateUploadDtoContentType,
  QuestionDto,
  RequirementFileDto,
} from '@/api/generated/model';
import {
  requirementsControllerComplete,
  requirementsControllerCreate,
  requirementsControllerDownload,
} from '@/api/generated/requirements/requirements';
import {
  useQuestionsControllerAnswer,
  useQuestionsControllerSend,
} from '@/api/generated/questions/questions';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { FilesStep } from '@/components/wizard/steps';
import {
  errorText,
  uploadFiles,
  xhrPut,
  type FileProgress,
  type UploadDeps,
} from '@/lib/wizard/submit';
import { checkFile, formatBytes, type WizardFile } from '@/lib/wizard/wizard';

const uploadDeps: UploadDeps = {
  createUpload: (projectId, body) =>
    requirementsControllerCreate(projectId, {
      ...body,
      contentType: body.contentType as CreateUploadDtoContentType,
    }),
  putFile: xhrPut,
  completeUpload: (projectId, fid) => requirementsControllerComplete(projectId, fid),
};

const FILE_STATUS: Record<string, { text: string; tone: 'green' | 'orange' | 'red' | 'gray' }> = {
  uploaded: { text: 'đã tải lên', tone: 'green' },
  pending: { text: 'chưa tải xong', tone: 'orange' },
  failed: { text: 'lỗi', tone: 'red' },
};

const Q_STATUS: Record<string, { text: string; tone: 'gray' | 'blue' | 'green' }> = {
  open: { text: 'chưa gửi', tone: 'gray' },
  sent: { text: 'đã gửi khách', tone: 'blue' },
  answered: { text: 'đã trả lời', tone: 'green' },
};

let seq = 0;

/** Tab Yêu cầu & Q&A (6a): file yêu cầu (tải về, tải thêm) và câu hỏi cho khách. */
export function RequirementsTab({
  projectId,
  files,
  questions,
  onChanged,
}: {
  projectId: string;
  files: RequirementFileDto[];
  questions: QuestionDto[];
  onChanged: () => void;
}) {
  const [picked, setPicked] = useState<WizardFile[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [progress, setProgress] = useState<Record<string, FileProgress>>({});
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const add = (list: File[]) => {
    const bad: string[] = [];
    const ok = list.flatMap((file) => {
      const c = checkFile(file);
      if (!c.ok) {
        bad.push(`${file.name}: ${c.reason}`);
        return [];
      }
      return [{ id: `n${++seq}`, file, contentType: c.contentType }];
    });
    setRejected(bad);
    setPicked((p) => [...p, ...ok]);
  };

  const upload = async () => {
    setUploading(true);
    const out = await uploadFiles(projectId, picked, progress, uploadDeps, {
      onFile: (id, fp) => setProgress((p) => ({ ...p, [id]: fp })),
    });
    setUploading(false);
    onChanged();
    const failed = picked.filter((f) => out[f.id]?.state === 'failed');
    if (failed.length === 0) {
      setPicked([]);
      setProgress({});
      setNotice('Đã tải thêm tài liệu yêu cầu.');
    } else {
      setPicked(failed);
      setNotice(null);
    }
  };

  const download = async (f: RequirementFileDto) => {
    try {
      const d = await requirementsControllerDownload(projectId, f.id);
      window.open(d.url, '_blank', 'noopener');
    } catch (e) {
      setNotice(`Không tải về được ${f.filename}: ${errorText(e)}`);
    }
  };

  return (
    <div className="grid items-start gap-4 desk:grid-cols-2">
      <section aria-labelledby="req-files" className="glass flex flex-col gap-3 rounded-[26px] p-5">
        <h2 id="req-files" className="m-0 text-lg font-bold">
          Tài liệu yêu cầu
        </h2>
        {files.length === 0 ? (
          <p className="m-0 text-sm text-ink-2">Chưa có tài liệu nào.</p>
        ) : (
          <ul aria-label="Tài liệu đã có" className="m-0 flex list-none flex-col gap-2 p-0">
            {files.map((f) => {
              const st = FILE_STATUS[f.status] ?? { text: f.status, tone: 'gray' as const };
              return (
                <li
                  key={f.id}
                  className="flex items-center gap-3 rounded-2xl bg-white/70 px-3.5 py-2.5"
                >
                  <Icon name="file" className="flex-none text-ink-2" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-semibold">{f.filename}</span>
                    <span className="flex items-center gap-2 text-xs text-ink-2">
                      {formatBytes(f.size)} <Chip tone={st.tone}>{st.text}</Chip>
                    </span>
                  </div>
                  {f.status === 'uploaded' ? (
                    <Button
                      size="sm"
                      onClick={() => void download(f)}
                      aria-label={`Tải về ${f.filename}`}
                    >
                      Tải về
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <h3 className="m-0 mt-2 text-sm font-semibold">Tải thêm tài liệu</h3>
        <FilesStep
          files={picked}
          progress={progress}
          rejected={rejected}
          locked={() => uploading}
          onAdd={add}
          onRemove={(id) => setPicked((p) => p.filter((f) => f.id !== id))}
        />
        {picked.length > 0 ? (
          <Button
            variant="primary"
            icon="upload"
            className="self-end"
            disabled={uploading}
            onClick={() => void upload()}
          >
            {uploading ? 'Đang tải…' : Object.keys(progress).length > 0 ? 'Thử lại' : 'Tải lên'}
          </Button>
        ) : null}
        {notice ? (
          <p role="status" className="m-0 text-sm font-semibold text-tone-green-fg">
            {notice}
          </p>
        ) : null}
      </section>
      <Questions projectId={projectId} questions={questions} onChanged={onChanged} />
    </div>
  );
}

function Questions({
  projectId,
  questions,
  onChanged,
}: {
  projectId: string;
  questions: QuestionDto[];
  onChanged: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const onError = (e: unknown) => setError(errorText(e));
  const send = useQuestionsControllerSend({
    mutation: {
      onSuccess: () => {
        setError(null);
        onChanged();
      },
      onError,
    },
  });
  const answer = useQuestionsControllerAnswer({
    mutation: {
      onSuccess: () => {
        setError(null);
        onChanged();
      },
      onError,
    },
  });
  const pending = questions.filter((q) => q.status !== 'answered');
  const answered = questions.filter((q) => q.status === 'answered');
  return (
    <section aria-labelledby="req-qa" className="glass flex flex-col gap-3 rounded-[26px] p-5">
      <h2 id="req-qa" className="m-0 text-lg font-bold">
        Q&amp;A với khách
        <span className="ml-2 text-sm font-semibold text-ink-2">
          {pending.length} chờ · {answered.length} đã trả lời
        </span>
      </h2>
      {questions.length === 0 ? (
        <p className="m-0 text-sm text-ink-2">Analyst chưa đặt câu hỏi nào.</p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="m-0 rounded-2xl bg-tone-red-bg px-4 py-3 text-sm text-tone-red-fg"
        >
          {error}
        </p>
      ) : null}
      <ul aria-label="Câu hỏi" className="m-0 flex list-none flex-col gap-2 p-0">
        {[...pending, ...answered].map((q) => {
          const st = Q_STATUS[q.status] ?? { text: q.status, tone: 'gray' as const };
          const draft = drafts[q.id] ?? '';
          return (
            <li key={q.id} className="flex flex-col gap-2 rounded-2xl bg-white/70 px-3.5 py-3">
              <p className="m-0 text-sm font-semibold">{q.text}</p>
              <span className="flex flex-wrap gap-1.5">
                <Chip tone={st.tone}>{st.text}</Chip>
                {q.blocking ? <Chip tone="orange">chặn tiến độ</Chip> : null}
              </span>
              {q.status === 'answered' ? (
                <p className="m-0 rounded-xl bg-tone-green-bg px-3 py-2 text-sm text-tone-green-fg">
                  {q.answer}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <textarea
                    rows={2}
                    aria-label={`Câu trả lời của khách: ${q.text}`}
                    placeholder="Nhập câu trả lời của khách"
                    value={draft}
                    onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                    className="w-full resize-y rounded-2xl border border-white/60 bg-white/80 px-3.5 py-2.5 text-sm outline-none focus:border-accent"
                  />
                  <div className="flex flex-wrap justify-end gap-2">
                    {q.status === 'open' ? (
                      <Button
                        size="sm"
                        disabled={send.isPending}
                        onClick={() => send.mutate({ projectId, qid: q.id })}
                      >
                        Đánh dấu đã gửi khách
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!draft.trim() || answer.isPending}
                      onClick={() =>
                        answer.mutate(
                          { projectId, qid: q.id, data: { answer: draft.trim() } },
                          { onSuccess: () => setDrafts((d) => ({ ...d, [q.id]: '' })) },
                        )
                      }
                    >
                      Lưu câu trả lời
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
