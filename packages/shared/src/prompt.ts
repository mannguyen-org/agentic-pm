/**
 * Ghép prompt cho một lần chạy agent (RUN-03, design 10.1–10.2). Hàm thuần.
 * 5 lớp: profile (system prompt) · skill (SKILL.md) · dự án (CLAUDE.md của repo) · task · feedback.
 */
import { z } from 'zod';
import { AGENT_ROLES, GATE_CODES, PHASE_CODES } from './lifecycle.js';
import { ORIGINAL_DIR, QA_FILE, runInputsSchema } from './run-inputs.js';
import { skillPinSchema } from './skill.js';

/**
 * Git cục bộ, luôn cấp cho mọi profile (RUN-05): luật runner bắt agent tự commit,
 * nên profile chỉ có Read/Write (Analyst, BA…) cũng cần. Không có push, không mạng.
 */
export const GIT_LOCAL_TOOLS: readonly string[] = [
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(git log:*)',
];

/** Khi profile không khai báo tool: chỉ đọc/ghi file và git cục bộ (không push, không mạng). */
export const DEFAULT_ALLOWED_TOOLS: readonly string[] = [
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  ...GIT_LOCAL_TOOLS,
];

/** Trạng thái gate (khớp enum GateStatus của DB). */
export const GATE_STATUSES = ['open', 'approved', 'rejected'] as const;

/** API trả về khi runner mở run (POST /tasks/:id/runs). */
export const runContextSchema = z
  .object({
    runId: z.uuid(),
    profile: z
      .object({
        role: z.enum(AGENT_ROLES),
        name: z.string(),
        model: z.string().min(1),
        systemPrompt: z.string(),
        allowedTools: z.array(z.string().min(1)),
        maxTurns: z.number().int().positive(),
      })
      .strict(),
    task: z
      .object({
        id: z.uuid(),
        title: z.string(),
        description: z.string(),
        skill: z.string().min(1),
        phase: z.enum(PHASE_CODES),
        projectName: z.string(),
        inputRefs: z.array(z.unknown()),
        dueDate: z.iso.datetime().nullable(),
      })
      .strict(),
    rework: z.boolean(),
    attempt: z.number().int().min(1),
    feedback: z.string(),
    /** SKL-01: skill đã ghim theo git SHA; null = không có repo skills hoặc chưa có skill này. */
    skill: skillPinSchema.nullable().default(null),
    /** SKL-01: ghi chú của API cho log run (vd. skill đổi nội dung mà không tăng version). */
    notes: z.array(z.string()).default([]),
    /** SKL-02: file yêu cầu + Q&A, runner đặt vào docs/requirements/ trước khi Claude chạy. */
    inputs: runInputsSchema.default({ requirementFiles: [], questions: [] }),
    /**
     * SKL-04: gate của các phase trước phase của task (Pilot 1: agent P1 tưởng G1 chưa duyệt).
     * API cũ không gửi → rỗng.
     */
    gates: z
      .array(
        z
          .object({
            code: z.enum(GATE_CODES),
            status: z.enum(GATE_STATUSES),
            decidedAt: z.iso.datetime().nullable(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
export type RunContext = z.infer<typeof runContextSchema>;

const GATE_STATUS_LABEL: Readonly<Record<(typeof GATE_STATUSES)[number], string>> = {
  open: 'chưa duyệt',
  approved: 'đã duyệt',
  rejected: 'bị từ chối',
};

/** Ngày dd/mm/yyyy theo giờ Việt Nam. */
function vnDate(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

/** Luật chung cho mọi agent, nối sau system prompt của profile. */
const RUNNER_RULES = `# Luật của Agentic PM Studio
- Bạn đang chạy tự động trong workspace là bản clone repo dự án, trên branch riêng của task.
- Không đọc, in ra hay ghi secret (.env, private key, token). Không gọi API triển khai (Coolify).
- Commit công việc bằng git theo Conventional Commits. Không push: runner tự push sau khi bạn xong.
- Cuối cùng ghi .agent/result.json: { "summary", "open_questions": [], "artifacts": [] } (thêm "tests_added", "coverage" 0–100 nếu có code). Không mở PR: Orchestrator tự mở.
- "open_questions" chỉ gồm câu hỏi MỚI cho PM/khách (không lặp câu đã có trong docs/requirements/qa.md); mỗi câu là chuỗi hoặc { "text", "blocking": true|false } (blocking = chặn tiến độ).
- File không thuộc code (báo cáo, sơ đồ, mock) đặt trong .agent/artifacts/ và khai trong "artifacts": [{ "path": "<đường dẫn tính từ .agent/artifacts, vd. bao-cao.md>", "type": "doc|diagram|mock|report|test" }]. Thư mục .agent/ không được commit.`;

/** Lớp 1 → system prompt; lớp 2–5 → prompt (đưa qua stdin). */
export function buildPrompt(
  ctx: RunContext,
  skillDoc: string | null,
): { systemPrompt: string; prompt: string } {
  const own = ctx.profile.systemPrompt.trim();
  const systemPrompt = own ? `${own}\n\n${RUNNER_RULES}` : RUNNER_RULES;

  const t = ctx.task;
  const parts: string[] = [];
  parts.push(
    `# Skill: ${t.skill}`,
    skillDoc ?? `_Chưa có SKILL.md cho skill \`${t.skill}\`. Làm theo mô tả task bên dưới._`,
  );
  parts.push(
    `# Dự án: ${t.projectName}`,
    'Đọc CLAUDE.md ở gốc repo trước khi làm (stack, quy ước, lệnh test) và các artifact đã duyệt trong docs/.',
  );
  parts.push(
    `# Task: ${t.title}`,
    `Phase ${t.phase} · vai trò ${ctx.profile.name} · lần chạy ${ctx.attempt}`,
    t.description.trim() || '(không có mô tả)',
  );
  if (t.inputRefs.length > 0) {
    parts.push(
      '## Input',
      t.inputRefs.map((r) => `- ${typeof r === 'string' ? r : JSON.stringify(r)}`).join('\n'),
    );
  }
  const { requirementFiles: files, questions } = ctx.inputs;
  if (files.length > 0 || questions.length > 0) {
    const blockingOpen = questions.filter((q) => q.blocking && q.status !== 'answered').length;
    const lines = files.map((f) => `- ${ORIGINAL_DIR}/${f.path} (${f.filename})`);
    if (questions.length > 0) {
      lines.push(
        `- ${QA_FILE} (${questions.length} câu hỏi, ${blockingOpen} blocking chưa trả lời)`,
      );
    }
    parts.push('## Yêu cầu & Q&A', 'Runner đã đặt sẵn trong repo (đã commit):', lines.join('\n'));
  }
  if (ctx.gates.length > 0) {
    const lines = ctx.gates.map((g) => {
      const label = GATE_STATUS_LABEL[g.status];
      return g.decidedAt && g.status !== 'open'
        ? `- ${g.code}: ${label} (${vnDate(g.decidedAt)})`
        : `- ${g.code}: ${label}`;
    });
    parts.push(
      '## Trạng thái gate',
      lines.join('\n'),
      'Artifact của phase đã qua gate duyệt là đầu vào chính thức của task này: dùng luôn, không hỏi lại trạng thái gate.',
    );
  }
  if (t.dueDate) parts.push(`Deadline: ${t.dueDate}`);
  if (ctx.rework) {
    parts.push(
      `# Feedback của PM (lần chạy ${ctx.attempt}, sửa theo các điểm dưới đây)`,
      ctx.feedback.trim(),
    );
  }
  return { systemPrompt, prompt: `${parts.join('\n\n')}\n` };
}

/** Tham số dòng lệnh cho `claude` headless. Prompt đưa qua stdin (không vướng giới hạn argv). */
export function claudeArgs(ctx: RunContext, systemPrompt: string): string[] {
  const base =
    ctx.profile.allowedTools.length > 0 ? ctx.profile.allowedTools : DEFAULT_ALLOWED_TOOLS;
  const tools = [...new Set([...base, ...GIT_LOCAL_TOOLS])];
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--max-turns',
    String(ctx.profile.maxTurns),
    '--model',
    ctx.profile.model,
    '--allowedTools',
    tools.join(','),
    '--append-system-prompt',
    systemPrompt,
  ];
}
