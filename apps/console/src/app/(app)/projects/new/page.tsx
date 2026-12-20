'use client';

import { useRef, useState } from 'react';
import type { CreateUploadDtoContentType } from '@/api/generated/model';
import { projectsControllerCreate } from '@/api/generated/projects/projects';
import {
  requirementsControllerComplete,
  requirementsControllerCreate,
} from '@/api/generated/requirements/requirements';
import { tasksControllerStart } from '@/api/generated/tasks/tasks';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import {
  BudgetStep,
  ConfirmStep,
  FilesStep,
  InfoStep,
  StackStep,
  Stepper,
} from '@/components/wizard/steps';
import { WizardResult } from '@/components/wizard/result';
import {
  initialProgress,
  submitProject,
  xhrPut,
  type SubmitDeps,
  type SubmitProgress,
  type UploadItem,
} from '@/lib/wizard/submit';
import {
  WIZARD_STEPS,
  briefFile,
  checkFile,
  emptyWizard,
  toCreateProject,
  validateStep,
  type StepErrors,
  type StepNo,
  type WizardState,
} from '@/lib/wizard/wizard';

const deps: SubmitDeps = {
  createProject: (dto) => projectsControllerCreate(dto),
  createUpload: (projectId, body) =>
    requirementsControllerCreate(projectId, {
      ...body,
      contentType: body.contentType as CreateUploadDtoContentType,
    }),
  putFile: xhrPut,
  completeUpload: (projectId, fid) => requirementsControllerComplete(projectId, fid),
  start: (projectId) => tasksControllerStart(projectId),
};

let seq = 0;
const nextId = () => `f${++seq}`;

/** UI-03 · Wizard tạo dự án: 5 bước → tạo (P0 draft) → tải file yêu cầu → start P0. */
export default function NewProjectPage() {
  const [s, setS] = useState<WizardState>(emptyWizard);
  const [step, setStep] = useState<StepNo>(1);
  const [errors, setErrors] = useState<StepErrors>({});
  const [rejected, setRejected] = useState<string[]>([]);
  const [progress, setProgress] = useState<SubmitProgress | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  /** Danh sách tải lên chốt ở lần gửi đầu (gồm mo-ta-du-an.md) để thử lại không sinh lại file. */
  const items = useRef<UploadItem[] | null>(null);

  const created = Boolean(progress?.projectId);
  const brief = briefFile(s.info);

  const go = (to: StepNo) => {
    setErrors({});
    setStep(to);
    window.scrollTo?.({ top: 0 });
  };

  const next = () => {
    const errs = validateStep(step, s);
    setErrors(errs);
    if (Object.keys(errs).length === 0 && step < 5) go((step + 1) as StepNo);
  };

  const addFiles = (list: File[]) => {
    const bad: string[] = [];
    const ok = list.flatMap((file) => {
      const c = checkFile(file);
      if (!c.ok) {
        bad.push(`${file.name}: ${c.reason}`);
        return [];
      }
      return [{ id: nextId(), file, contentType: c.contentType }];
    });
    setRejected(bad);
    setErrors({});
    setS((p) => ({ ...p, files: [...p.files, ...ok] }));
  };

  const submit = async (skipFailed = false) => {
    setBusy(true);
    setFailure(null);
    if (!items.current) {
      const b = briefFile(s.info);
      items.current = [
        ...(b ? [{ id: 'brief', file: b, contentType: 'text/markdown' }] : []),
        ...s.files,
      ];
    }
    const list = items.current;
    const r = await submitProject(
      toCreateProject(s),
      list,
      progress ?? initialProgress(list),
      deps,
      { skipFailed, onProgress: setProgress },
    );
    setBusy(false);
    setProgress(r.progress);
    if (r.outcome === 'started') {
      setDone(true);
      return;
    }
    if (r.outcome === 'code_taken' || r.outcome === 'create_failed') {
      // Chưa có dự án: lần sau gửi lại từ đầu, file tóm tắt sinh lại theo nội dung mới.
      items.current = null;
      setProgress(null);
    }
    if (r.outcome === 'code_taken') {
      setStep(1);
      setErrors({ code: `Mã ${s.info.code} đã có dự án khác dùng. Đổi mã rồi gửi lại.` });
      return;
    }
    setFailure(
      r.outcome === 'files_failed'
        ? 'Dự án đã tạo, nhưng một số file chưa tải được. Thử lại file lỗi hoặc bỏ qua để chạy.'
        : r.outcome === 'start_failed'
          ? `Dự án và file đã sẵn sàng, nhưng chưa bắt đầu được P0: ${r.error ?? ''}`
          : `Không tạo được dự án: ${r.error ?? ''}`,
    );
  };

  if (done && progress?.project && progress.start && items.current) {
    return (
      <WizardResult
        project={progress.project}
        start={progress.start}
        items={items.current}
        files={progress.files}
      />
    );
  }

  const title = WIZARD_STEPS[step - 1]?.title ?? '';
  const fileProgress = progress?.files ?? {};
  const failedFiles = Object.values(fileProgress).some((f) => f.state === 'failed');

  return (
    <>
      <PageHeader
        title="Tạo dự án mới"
        subtitle="Khai báo dự án, tải yêu cầu, rồi để Analyst bắt đầu P0 · Intake."
        crumb={{ parent: { label: 'Dự án', href: '/projects' }, current: 'Tạo mới' }}
      />
      <section
        aria-labelledby="wizard-step"
        className="glass mx-auto flex w-full max-w-[880px] flex-col gap-5 rounded-[26px] px-5 py-6 md:px-8"
      >
        <Stepper step={step} />
        <h2 id="wizard-step" className="m-0 text-xl font-bold">
          Bước {step}/5 · {title}
        </h2>

        {step === 1 ? (
          <InfoStep
            info={s.info}
            errors={errors}
            onChange={(patch) => setS((p) => ({ ...p, info: { ...p.info, ...patch } }))}
          />
        ) : null}
        {step === 2 ? (
          <FilesStep
            files={s.files}
            progress={fileProgress}
            rejected={rejected}
            error={errors['files']}
            locked={() => created}
            onAdd={addFiles}
            onRemove={(id) => setS((p) => ({ ...p, files: p.files.filter((f) => f.id !== id) }))}
          />
        ) : null}
        {step === 3 ? (
          <StackStep
            stack={s.stack}
            onChange={(patch) => setS((p) => ({ ...p, stack: { ...p.stack, ...patch } }))}
          />
        ) : null}
        {step === 4 ? (
          <BudgetStep
            budget={s.budget}
            errors={errors}
            onChange={(patch) => setS((p) => ({ ...p, budget: { ...p.budget, ...patch } }))}
          />
        ) : null}
        {step === 5 ? (
          <>
            <ConfirmStep s={s} briefName={brief ? brief.name : null} />
            {progress && items.current && items.current.length > 0 ? (
              <FilesStep
                files={items.current.map((i) => ({ ...i, file: i.file as File }))}
                progress={fileProgress}
                rejected={[]}
                locked={() => true}
                readOnly
                onAdd={() => undefined}
                onRemove={() => undefined}
              />
            ) : null}
          </>
        ) : null}

        {failure ? (
          <div
            role="alert"
            className="rounded-2xl bg-tone-red-bg px-4 py-3 text-sm text-tone-red-fg"
          >
            {failure}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[rgb(60_60_67/0.10)] pt-4">
          {step > 1 && !created ? (
            <Button onClick={() => go((step - 1) as StepNo)} disabled={busy}>
              ← Quay lại
            </Button>
          ) : (
            <span />
          )}
          {step < 5 ? (
            <Button variant="primary" onClick={next}>
              Tiếp tục →
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2.5">
              {failedFiles && !busy ? (
                <Button variant="danger" onClick={() => void submit(true)}>
                  Bỏ qua file lỗi &amp; chạy
                </Button>
              ) : null}
              <Button
                variant="primary"
                icon={created ? 'retry' : 'play'}
                disabled={busy}
                onClick={() => void submit(false)}
              >
                {busy ? 'Đang tạo…' : created ? 'Thử lại' : 'Tạo & chạy'}
              </Button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
