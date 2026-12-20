'use client';

import { AGENT_ROLES, PHASE_TEMPLATES, type AgentRole } from '@agentic-pm/shared';
import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Meter } from '@/components/ui/meter';
import type { FileProgress } from '@/lib/wizard/submit';
import {
  ACCEPT,
  BACKUPS,
  BRIEF_FILENAME,
  DATABASES,
  ENVIRONMENTS,
  SERVICES,
  TEMPLATES,
  WIZARD_STEPS,
  formatBytes,
  formatDate,
  labelOf,
  type BudgetState,
  type InfoState,
  type StackState,
  type StepErrors,
  type StepNo,
  type WizardFile,
  type WizardState,
} from '@/lib/wizard/wizard';
import { cn } from '@/lib/utils';

export const FIELD =
  'w-full rounded-2xl border border-white/60 bg-white/75 px-4 py-3 text-base text-ink outline-none focus:border-accent aria-invalid:border-[#ff3b30]';

export function Stepper({ step }: { step: StepNo }) {
  return (
    <ol aria-label="Các bước tạo dự án" className="m-0 flex list-none gap-2 p-0">
      {WIZARD_STEPS.map((s) => {
        const state = s.n < step ? 'done' : s.n === step ? 'current' : 'todo';
        return (
          <li
            key={s.n}
            aria-current={state === 'current' ? 'step' : undefined}
            className="flex min-w-0 flex-1 flex-col gap-1.5"
          >
            <span
              className={cn(
                'block h-1.5 rounded-full',
                state === 'todo' ? 'bg-[rgb(60_60_67/0.12)]' : 'bg-accent',
              )}
            />
            <span
              className={cn(
                'truncate text-xs font-semibold',
                state === 'current' ? 'text-ink' : 'text-ink-2',
                state !== 'current' && 'hidden md:block',
              )}
            >
              {s.n}. {s.title}
              {state === 'done' ? <span className="sr-only"> (xong)</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-err`} className="m-0 text-[13px] font-semibold text-tone-red-fg">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="m-0 text-[13px] text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const described = (id: string, error?: string, hint?: string) =>
  error ? `${id}-err` : hint ? `${id}-hint` : undefined;

export function InfoStep({
  info,
  errors,
  onChange,
}: {
  info: InfoState;
  errors: StepErrors;
  onChange: (patch: Partial<InfoState>) => void;
}) {
  const codeHint = 'Chữ IN HOA, số, gạch ngang. Dùng làm tên repo GitHub.';
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field id="w-code" label="Mã dự án" hint={codeHint} error={errors['code']}>
        <input
          id="w-code"
          className={cn(FIELD, 'font-mono uppercase')}
          value={info.code}
          placeholder="BOOKING-SPA"
          autoComplete="off"
          aria-invalid={errors['code'] ? true : undefined}
          aria-describedby={described('w-code', errors['code'], codeHint)}
          onChange={(e) => onChange({ code: e.target.value.toUpperCase().replace(/\s+/g, '-') })}
        />
      </Field>
      <Field id="w-name" label="Tên dự án" error={errors['name']}>
        <input
          id="w-name"
          className={FIELD}
          value={info.name}
          placeholder="Đặt lịch online cho spa"
          aria-invalid={errors['name'] ? true : undefined}
          aria-describedby={described('w-name', errors['name'])}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </Field>
      <Field id="w-customer" label="Khách hàng (tuỳ chọn)" error={errors['customerName']}>
        <input
          id="w-customer"
          className={FIELD}
          value={info.customerName}
          placeholder="Tên khách hàng mới"
          aria-invalid={errors['customerName'] ? true : undefined}
          aria-describedby={described('w-customer', errors['customerName'])}
          onChange={(e) => onChange({ customerName: e.target.value })}
        />
      </Field>
      <Field id="w-email" label="Email khách (tuỳ chọn)" error={errors['customerEmail']}>
        <input
          id="w-email"
          type="email"
          className={FIELD}
          value={info.customerEmail}
          placeholder="lienhe@khachhang.vn"
          aria-invalid={errors['customerEmail'] ? true : undefined}
          aria-describedby={described('w-email', errors['customerEmail'])}
          onChange={(e) => onChange({ customerEmail: e.target.value.trim() })}
        />
      </Field>
      <Field id="w-date" label="Hạn mong muốn (tuỳ chọn)">
        <input
          id="w-date"
          type="date"
          className={FIELD}
          value={info.targetDate}
          onChange={(e) => onChange({ targetDate: e.target.value })}
        />
      </Field>
      <div className="md:col-span-2">
        <Field
          id="w-desc"
          label="Mô tả ngắn"
          hint={`Lưu thành ${BRIEF_FILENAME} cùng tài liệu yêu cầu, để Analyst đọc.`}
          error={errors['description']}
        >
          <textarea
            id="w-desc"
            rows={4}
            className={cn(FIELD, 'resize-y')}
            value={info.description}
            placeholder="Khách cần gì, ai dùng, ràng buộc quan trọng…"
            aria-describedby="w-desc-hint"
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}

function fileStatus(fp: FileProgress | undefined, size: number): ReactNode {
  if (!fp || fp.state === 'pending') return formatBytes(size);
  if (fp.state === 'failed') return <span className="text-tone-red-fg">Lỗi: {fp.error}</span>;
  if (fp.state === 'uploading') return `Đang tải… ${fp.pct}%`;
  if (fp.state === 'done') return `Đã tải lên · ${formatBytes(size)}`;
  return 'Đã bỏ qua';
}

export function FilesStep({
  files,
  progress,
  rejected,
  error,
  locked,
  readOnly = false,
  onAdd,
  onRemove,
}: {
  files: WizardFile[];
  /** Chỉ hiện danh sách + tiến độ (bước 5 sau khi đã tạo dự án). */
  readOnly?: boolean;
  progress: Record<string, FileProgress>;
  rejected: string[];
  error?: string | undefined;
  locked: (id: string) => boolean;
  onAdd: (list: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    onAdd(Array.from(e.dataTransfer.files));
  };
  return (
    <div className="flex flex-col gap-3">
      {readOnly ? null : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
          data-testid="dropzone"
          className={cn(
            'flex flex-col items-center gap-2 rounded-[22px] border-2 border-dashed px-5 py-8 text-center',
            over ? 'border-accent bg-tone-blue-bg' : 'border-[rgb(60_60_67/0.22)] bg-white/45',
          )}
        >
          <span className="flex size-12 items-center justify-center rounded-2xl bg-tone-blue-bg text-tone-blue-fg">
            <Icon name="upload" size={24} />
          </span>
          <p className="m-0 font-semibold">Kéo thả tài liệu yêu cầu vào đây</p>
          <p className="m-0 text-[13px] text-ink-2">
            PDF, DOCX, MD, TXT, ảnh · tối đa 50 MB mỗi file
          </p>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="mt-1 min-h-10 cursor-pointer rounded-full border border-[#0a6cff]/30 bg-white/80 px-4 text-sm font-semibold text-tone-blue-fg"
          >
            Chọn file
          </button>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            aria-label="Chọn file yêu cầu"
            onChange={(e) => {
              onAdd(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </div>
      )}
      {rejected.length > 0 ? (
        <div
          role="alert"
          className="rounded-2xl bg-tone-orange-bg px-4 py-3 text-sm text-tone-orange-fg"
        >
          {rejected.map((r) => (
            <p key={r} className="m-0">
              {r}
            </p>
          ))}
        </div>
      ) : null}
      {error ? <p className="m-0 text-[13px] font-semibold text-tone-red-fg">{error}</p> : null}
      {files.length > 0 ? (
        <ul aria-label="File đã chọn" className="m-0 flex list-none flex-col gap-2 p-0">
          {files.map((f) => {
            const fp = progress[f.id];
            return (
              <li
                key={f.id}
                className="flex items-center gap-3 rounded-2xl bg-white/60 px-3.5 py-2.5"
              >
                <Icon name="file" className="flex-none text-ink-2" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-sm font-semibold">{f.file.name}</span>
                  <span className="text-xs text-ink-2">{fileStatus(fp, f.file.size)}</span>
                  {fp?.state === 'uploading' ? (
                    <Meter value={fp.pct} label={`Tiến độ tải ${f.file.name}`} />
                  ) : null}
                </div>
                {!locked(f.id) ? (
                  <button
                    type="button"
                    onClick={() => onRemove(f.id)}
                    aria-label={`Bỏ ${f.file.name}`}
                    className="flex size-9 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-2 hover:bg-white/80"
                  >
                    <Icon name="close" size={18} />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function Toggle({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm font-semibold',
        checked
          ? 'border-[#0a6cff]/35 bg-tone-blue-bg text-tone-blue-fg'
          : 'border-white/60 bg-white/60 text-ink',
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-[#0a6cff]"
      />
      {label}
    </label>
  );
}

const toggleIn = (list: string[], id: string, on: boolean) =>
  on ? [...new Set([...list, id])] : list.filter((x) => x !== id);

export function StackStep({
  stack,
  onChange,
}: {
  stack: StackState;
  onChange: (patch: Partial<StackState>) => void;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field id="w-template" label="Template repo">
        <select
          id="w-template"
          className={FIELD}
          value={stack.template}
          onChange={(e) => onChange({ template: e.target.value })}
        >
          {TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>
      <Field id="w-db" label="Database">
        <select
          id="w-db"
          className={FIELD}
          value={stack.database}
          onChange={(e) => onChange({ database: e.target.value })}
        >
          {DATABASES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-semibold">Dịch vụ phụ</legend>
        <div className="flex flex-wrap gap-2">
          {SERVICES.map((s) => (
            <Toggle
              key={s.id}
              label={s.label}
              checked={stack.services.includes(s.id)}
              onChange={(on) => onChange({ services: toggleIn(stack.services, s.id, on) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-semibold">Môi trường</legend>
        <div className="flex flex-wrap gap-2">
          {ENVIRONMENTS.map((s) => (
            <Toggle
              key={s.id}
              label={s.label}
              checked={stack.environments.includes(s.id)}
              onChange={(on) => onChange({ environments: toggleIn(stack.environments, s.id, on) })}
            />
          ))}
        </div>
      </fieldset>
      <Field id="w-git" label="Git provider">
        <input id="w-git" className={FIELD} value="GitHub" readOnly />
      </Field>
      <Field id="w-backup" label="Backup database">
        <select
          id="w-backup"
          className={FIELD}
          value={stack.backup}
          onChange={(e) => onChange({ backup: e.target.value })}
        >
          {BACKUPS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>
      <p className="m-0 rounded-2xl bg-tone-blue-bg px-4 py-3 text-sm text-tone-blue-fg md:col-span-2">
        Lựa chọn được lưu vào cấu hình dự án. Repo GitHub tạo ngay khi bấm “Tạo &amp; chạy”; môi
        trường trên Coolify sẽ được tạo tự động ở bước CF-02.
      </p>
    </div>
  );
}

const ROLE_LABEL: Record<AgentRole, string> = {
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

/** Agent tham gia theo template phase: role → các phase có bước của role đó. */
export function agentRoster(): { role: AgentRole; label: string; phases: string[] }[] {
  return AGENT_ROLES.map((role) => ({
    role,
    label: ROLE_LABEL[role],
    phases: PHASE_TEMPLATES.filter((p) => p.steps.some((s) => s.role === role)).map((p) => p.code),
  })).filter((a) => a.phases.length > 0);
}

export function BudgetStep({
  budget,
  errors,
  onChange,
}: {
  budget: BudgetState;
  errors: StepErrors;
  onChange: (patch: Partial<BudgetState>) => void;
}) {
  const hint = 'Tính trên tổng token mọi agent run của dự án.';
  return (
    <div className="flex flex-col gap-5">
      <div className="grid items-end gap-3 md:grid-cols-2">
        <Field
          id="w-budget"
          label="Ngân sách (triệu token)"
          hint={hint}
          error={errors['millionTokens']}
        >
          <input
            id="w-budget"
            type="number"
            min={0.1}
            step={0.5}
            inputMode="decimal"
            className={FIELD}
            disabled={budget.unlimited}
            value={budget.unlimited ? '' : budget.millionTokens}
            aria-invalid={errors['millionTokens'] ? true : undefined}
            aria-describedby={described('w-budget', errors['millionTokens'], hint)}
            onChange={(e) => onChange({ millionTokens: Number(e.target.value) })}
          />
        </Field>
        <div className="pb-1 md:pb-7">
          <Toggle
            label="Không giới hạn"
            checked={budget.unlimited}
            onChange={(unlimited) => onChange({ unlimited })}
          />
        </div>
      </div>
      <section aria-labelledby="w-agents">
        <h3 id="w-agents" className="m-0 mb-2 text-sm font-semibold">
          Agent tham gia
        </h3>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {agentRoster().map((a) => (
            <li
              key={a.role}
              className="flex items-center gap-2 rounded-full bg-white/60 py-1.5 pr-2 pl-3.5 text-sm font-semibold"
            >
              {a.label}
              <Chip tone="gray">{a.phases.join(' · ')}</Chip>
            </li>
          ))}
        </ul>
      </section>
      <p className="m-0 rounded-2xl bg-tone-blue-bg px-4 py-3 text-sm text-tone-blue-fg">
        Model và trần mỗi run chỉnh ở Cài đặt (UI-10). Ngân sách theo USD sẽ có ở API-09.
      </p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-t border-[rgb(60_60_67/0.10)] py-3 first:border-t-0 md:flex-row md:gap-4">
      <dt className="w-36 flex-none text-sm text-ink-2">{label}</dt>
      <dd className="m-0 min-w-0 text-sm font-semibold">{children}</dd>
    </div>
  );
}

export function ConfirmStep({ s, briefName }: { s: WizardState; briefName: string | null }) {
  const { info, stack, budget, files } = s;
  const docs = [...(briefName ? [briefName] : []), ...files.map((f) => f.file.name)];
  return (
    <div className="flex flex-col gap-4">
      <dl className="m-0">
        <Row label="Dự án">
          {info.code} · {info.name}
          {info.customerName ? ` · ${info.customerName}` : ''}
          {info.targetDate ? ` · hạn ${formatDate(info.targetDate)}` : ''}
        </Row>
        <Row label="Yêu cầu">{docs.length > 0 ? docs.join(', ') : 'Chưa có tài liệu'}</Row>
        <Row label="Stack">
          {labelOf(TEMPLATES, stack.template)} · {labelOf(DATABASES, stack.database)}
          {stack.services.length > 0
            ? ` · ${stack.services.map((x) => labelOf(SERVICES, x)).join(', ')}`
            : ''}
        </Row>
        <Row label="Coolify">
          {stack.environments.map((x) => labelOf(ENVIRONMENTS, x)).join(', ') || 'Không môi trường'}
          {' · '}
          {labelOf(BACKUPS, stack.backup)}
        </Row>
        <Row label="Ngân sách">
          {budget.unlimited
            ? 'Không giới hạn'
            : `${budget.millionTokens.toLocaleString('vi-VN')} triệu token`}
        </Row>
      </dl>
      <p className="m-0 rounded-2xl bg-tone-blue-bg px-4 py-3 text-sm text-tone-blue-fg">
        Analyst sẽ phân tích yêu cầu ngay khi bấm “Tạo &amp; chạy” (P0 · Intake), rồi gửi câu hỏi
        cho anh duyệt ở gate G1.
      </p>
    </div>
  );
}
