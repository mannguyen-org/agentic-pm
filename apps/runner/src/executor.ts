import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AgentJob,
  buildPrompt,
  claudeArgs,
  createUsageMeter,
  parseStreamLine,
  type RunContext,
  type RunEventKind,
  type RunExitStatus,
} from '@agentic-pm/shared';
import { claudeEnv, runClaude } from './claude.js';
import type { ClaudeAuth } from './config.js';

export interface ExecContext {
  job: AgentJob;
  /** Ngữ cảnh từ API (POST /tasks/:id/runs). */
  run: RunContext;
  /** Workspace đã clone, đang đứng trên branch agent/<task>. */
  dir: string;
  sink: { push(kind: RunEventKind, text: string): void };
  /** Đăng ký nhận lệnh huỷ của PM (gọi ngay nếu đã huỷ trước đó). */
  onCancel(cb: () => void): void;
}

export interface RunOutcome {
  status: RunExitStatus;
  usage: { tokensIn: number; tokensOut: number };
  costUsd: number | null;
}

export type Executor = (ctx: ExecContext) => Promise<RunOutcome>;

/** SKILL.md của skill trong workspace (.claude/skills/<skill>/), SKL-01 sẽ mount repo skills vào đây. */
async function readSkill(dir: string, skill: string): Promise<string | null> {
  try {
    return await readFile(join(dir, '.claude', 'skills', skill, 'SKILL.md'), 'utf8');
  } catch {
    return null;
  }
}

/**
 * RUN-03: chạy Claude Code headless trong workspace (design 10.2).
 * Dừng khi quá timeout của job, vượt ngân sách token, hoặc PM huỷ.
 */
export function claudeExecutor(o: {
  bin: string;
  auth: ClaudeAuth;
  /** Độ dài một "phút" của timeout (test rút ngắn). */
  minuteMs?: number;
  killGraceMs?: number;
}): Executor {
  return async (ctx) => {
    const { job, run, dir, sink } = ctx;
    const skillDoc = await readSkill(dir, job.skill);
    if (!skillDoc)
      sink.push('info', `Chưa có SKILL.md cho skill ${job.skill}, chạy theo mô tả task`);
    const { systemPrompt, prompt } = buildPrompt(run, skillDoc);
    await mkdir(join(dir, '.agent'), { recursive: true });
    await writeFile(join(dir, '.agent', 'prompt.md'), prompt);

    const limit = Math.min(job.budget.maxTokens, job.budget.projectRemaining ?? Infinity);
    const meter = createUsageMeter();
    let result: ReturnType<typeof parseStreamLine>['result'];
    const proc = runClaude({
      bin: o.bin,
      args: claudeArgs(run, systemPrompt),
      stdin: prompt,
      cwd: dir,
      env: claudeEnv(o.auth),
      timeoutMs: job.timeoutMin * (o.minuteMs ?? 60_000),
      killGraceMs: o.killGraceMs,
      onLine: (line) => {
        const p = parseStreamLine(line);
        for (const e of p.events) sink.push(e.kind, e.text);
        if (p.usage) {
          meter.add(p.usage.messageId, p.usage.usage);
          if (meter.billable() > limit) {
            sink.push('error', `Vượt ngân sách ${limit} token, dừng Claude`);
            proc.kill('budget_exceeded');
          }
        }
        if (p.result) result = p.result;
      },
    });
    ctx.onCancel(() => {
      sink.push('info', 'PM huỷ run, dừng Claude');
      proc.kill('cancelled');
    });
    const r = await proc.done;

    const t = meter.totals();
    const out = (status: RunExitStatus): RunOutcome => ({
      status,
      usage: { tokensIn: t.tokensIn, tokensOut: t.tokensOut },
      costUsd: result?.costUsd ?? null,
    });
    if (r.killedBy === 'timeout') {
      sink.push('error', `Quá thời gian ${job.timeoutMin} phút, đã dừng Claude`);
      return out('timeout');
    }
    if (r.killedBy === 'cancelled' || r.killedBy === 'budget_exceeded') return out(r.killedBy);
    if (result?.rateLimited) {
      sink.push('error', 'Hết hạn mức subscription Claude (hoặc bị giới hạn tốc độ), thử lại sau');
      return out('failed');
    }
    if (result?.ok && r.code === 0) return out('success');
    if (r.stderr.trim())
      sink.push('error', `claude exit ${r.code ?? r.signal}: ${r.stderr.trim()}`);
    return out('failed');
  };
}
