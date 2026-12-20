import { z } from 'zod';
import type { CreateProjectDto } from '@/api/generated/model';

/** Logic thuần của Wizard tạo dự án (UI-03). Trang chỉ ghép state + gọi các hàm ở đây. */

export const WIZARD_STEPS = [
  { n: 1, title: 'Thông tin' },
  { n: 2, title: 'Yêu cầu' },
  { n: 3, title: 'Stack & Coolify' },
  { n: 4, title: 'Agent & Budget' },
  { n: 5, title: 'Xác nhận' },
] as const;
export type StepNo = (typeof WIZARD_STEPS)[number]['n'];

/** Khớp chính sách upload của API (API-03). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const EXT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
export const ACCEPT = Object.keys(EXT_TYPES)
  .map((e) => `.${e}`)
  .join(',');

export const TEMPLATES = [
  { id: 'nextjs-nestjs', label: 'Next.js + NestJS (monorepo)' },
  { id: 'nextjs', label: 'Next.js (fullstack)' },
  { id: 'nestjs-api', label: 'NestJS API' },
] as const;
export const DATABASES = [
  { id: 'postgres-16', label: 'PostgreSQL 16 (Coolify)' },
  { id: 'none', label: 'Không cần database' },
] as const;
export const SERVICES = [
  { id: 'redis', label: 'Redis' },
  { id: 's3', label: 'Lưu file S3 (Garage)' },
] as const;
export const ENVIRONMENTS = [
  { id: 'preview', label: 'Preview theo PR' },
  { id: 'staging', label: 'Staging' },
  { id: 'production', label: 'Production' },
] as const;
export const BACKUPS = [
  { id: 'daily-14', label: 'Hằng ngày 02:00 · giữ 14 bản' },
  { id: 'daily-7', label: 'Hằng ngày 02:00 · giữ 7 bản' },
  { id: 'none', label: 'Không backup' },
] as const;

export interface InfoState {
  code: string;
  name: string;
  customerName: string;
  customerEmail: string;
  /** yyyy-mm-dd từ <input type="date"> */
  targetDate: string;
  description: string;
}
export interface StackState {
  template: string;
  database: string;
  services: string[];
  environments: string[];
  backup: string;
}
export interface BudgetState {
  unlimited: boolean;
  millionTokens: number;
}
export interface WizardFile {
  id: string;
  file: File;
  contentType: string;
}
export interface WizardState {
  info: InfoState;
  files: WizardFile[];
  stack: StackState;
  budget: BudgetState;
}

export function emptyWizard(): WizardState {
  return {
    info: {
      code: '',
      name: '',
      customerName: '',
      customerEmail: '',
      targetDate: '',
      description: '',
    },
    files: [],
    stack: {
      template: TEMPLATES[0].id,
      database: DATABASES[0].id,
      services: ['redis', 's3'],
      environments: ENVIRONMENTS.map((e) => e.id),
      backup: BACKUPS[0].id,
    },
    budget: { unlimited: false, millionTokens: 5 },
  };
}

export const CODE_RE = /^[A-Z][A-Z0-9-]{1,31}$/;

const infoSchema = z
  .object({
    code: z.string().regex(CODE_RE, 'Mã 2–32 ký tự: chữ IN HOA, số, gạch ngang; bắt đầu bằng chữ'),
    name: z.string().trim().min(1, 'Nhập tên dự án').max(200, 'Tên tối đa 200 ký tự'),
    customerName: z.string().trim().max(200),
    customerEmail: z.union([z.literal(''), z.email('Email không hợp lệ')]),
    targetDate: z.string(),
    description: z.string().max(20_000, 'Mô tả tối đa 20.000 ký tự'),
  })
  .superRefine((v, ctx) => {
    if (v.customerEmail && !v.customerName.trim()) {
      ctx.addIssue({ code: 'custom', path: ['customerName'], message: 'Nhập tên khách hàng' });
    }
  });

export type StepErrors = Record<string, string>;

function issues(r: z.ZodSafeParseResult<unknown>): StepErrors {
  if (r.success) return {};
  const out: StepErrors = {};
  for (const i of r.error.issues) {
    const k = String(i.path[0] ?? 'form');
    out[k] ??= i.message;
  }
  return out;
}

/** Lỗi của một bước; `{}` = được qua bước. */
export function validateStep(step: StepNo, s: WizardState): StepErrors {
  switch (step) {
    case 1:
      return issues(infoSchema.safeParse(s.info));
    case 2:
      return s.files.length === 0 && !s.info.description.trim()
        ? { files: 'Thêm ít nhất một tài liệu yêu cầu, hoặc quay lại bước 1 nhập mô tả ngắn' }
        : {};
    case 3:
      return s.stack.template ? {} : { template: 'Chọn template repo' };
    case 4:
      return !s.budget.unlimited && !(s.budget.millionTokens > 0)
        ? { millionTokens: 'Ngân sách phải lớn hơn 0, hoặc chọn không giới hạn' }
        : {};
    case 5:
      return {};
  }
}

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
};

export type FileCheck = { ok: true; contentType: string } | { ok: false; reason: string };

/** Kiểm file trước khi thêm vào danh sách. Content type suy từ đuôi file (trình duyệt hay để trống với .md). */
export function checkFile(f: { name: string; type: string; size: number }): FileCheck {
  const contentType = EXT_TYPES[extOf(f.name)];
  if (!contentType) return { ok: false, reason: 'Chỉ nhận PDF, DOCX, MD, TXT, PNG, JPG, WEBP' };
  if (f.size <= 0) return { ok: false, reason: 'File rỗng' };
  if (f.size > MAX_FILE_BYTES) return { ok: false, reason: 'File vượt quá 50 MB' };
  return { ok: true, contentType };
}

export const BRIEF_FILENAME = 'mo-ta-du-an.md';

export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** 2a: mô tả, hạn, khách → file yêu cầu `mo-ta-du-an.md`. Không có mô tả và hạn → null. */
export function briefFile(info: InfoState): File | null {
  const desc = info.description.trim();
  if (!desc && !info.targetDate) return null;
  const lines = [`# ${info.code} · ${info.name.trim()}`, ''];
  if (info.customerName.trim()) {
    const email = info.customerEmail ? ` <${info.customerEmail}>` : '';
    lines.push(`- **Khách hàng:** ${info.customerName.trim()}${email}`);
  }
  if (info.targetDate) lines.push(`- **Hạn mong muốn:** ${formatDate(info.targetDate)}`);
  lines.push('- **Nguồn:** PM nhập trong Wizard tạo dự án', '');
  if (desc) lines.push('## Mô tả', '', desc, '');
  return new File([lines.join('\n')], BRIEF_FILENAME, { type: 'text/markdown' });
}

/** Payload `POST /projects`: P0 giữ draft (1a), khách mới (5a), stack (3a), token (4a). */
export function toCreateProject(s: WizardState): CreateProjectDto {
  const { info, stack, budget } = s;
  const dto: CreateProjectDto = {
    code: info.code,
    name: info.name.trim(),
    tokenBudget: budget.unlimited ? null : Math.round(budget.millionTokens * 1_000_000),
    techStack: {
      source: 'wizard',
      template: stack.template,
      database: stack.database,
      services: stack.services,
      environments: stack.environments,
      backup: stack.backup,
      gitProvider: 'github',
    },
    bootstrapRepo: true,
    startFirstPhase: false,
  };
  if (info.customerName.trim()) {
    dto.customer = {
      name: info.customerName.trim(),
      ...(info.customerEmail ? { contactEmail: info.customerEmail } : {}),
    };
  }
  return dto;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export const labelOf = (list: readonly { id: string; label: string }[], id: string): string =>
  list.find((x) => x.id === id)?.label ?? id;
