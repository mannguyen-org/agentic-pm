import { readFile } from 'node:fs/promises';
import {
  type AgentJob,
  type RunContext,
  type RunResult,
  DESIGN_CHECK_SKILLS,
  MOCK_CHECK_SKILLS,
  STORY_CHECK_SKILLS,
} from '@agentic-pm/shared';
import type { ApiClient, RunChecks } from './api-client.js';
import type { CancelWatcher } from './cancel.js';
import { checkDesign, defaultDesignTools, type DesignTools } from './design.js';
import { checkMock, defaultMockTools, type MockTools } from './mock.js';
import { createEventSink } from './event-sink.js';
import { type DiskLimits, type DiskUsage, diskVerdict } from './disk.js';
import type { Executor, RunOutcome } from './executor.js';
import { commitLeftovers, mountSkill, prepareRepo, pushBranch } from './git.js';
import { syncInputs } from './inputs.js';
import { collectResult } from './result.js';
import { checkStories } from './stories.js';
import { createWorkspace, removeWorkspace } from './workspace.js';

export interface RunDeps {
  api: ApiClient;
  workspacesDir: string;
  heartbeat: { setRun(taskId: string | null): void };
  executor: Executor;
  log: (msg: string) => void;
  /** Lệnh huỷ qua Redis (4a); không có thì chỉ dựa vào phản hồi của API. */
  cancels?: Pick<CancelWatcher, 'watch'> | undefined;
  /** Secret cần che trong log (khoá Claude, token runner). */
  secrets?: string[] | undefined;
  flushMs?: number | undefined;
  /** RUN-05 (4a): đo đĩa /workspaces trước mỗi job; không có thì bỏ qua. */
  disk?: (() => Promise<DiskUsage>) | undefined;
  diskLimits?: DiskLimits | undefined;
  /** SKL-02: tải file yêu cầu (URL ký sẵn); mặc định fetch toàn cục. */
  fetch?: ((url: string) => Promise<Response>) | undefined;
  /** SKL-05: render Mermaid + lint OpenAPI; mặc định mmdc và Spectral trong image runner. */
  design?: DesignTools | undefined;
  /** SKL-06: build CSS + chụp mock + render sơ đồ UI; mặc định Tailwind, Chromium, mmdc. */
  mock?: MockTools | undefined;
}

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Tín hiệu huỷ: nhận từ Redis hoặc từ phản hồi API; người đăng ký muộn vẫn được gọi. */
function cancelSignal() {
  let fired = false;
  const cbs: Array<() => void> = [];
  return {
    fire() {
      if (fired) return;
      fired = true;
      for (const cb of cbs.splice(0)) cb();
    },
    on(cb: () => void) {
      if (fired) cb();
      else cbs.push(cb);
    },
  };
}

/**
 * Một job: start → mở run → workspace → token repo → clone + branch → Claude → đọc result.json →
 * upload artifact → push → đóng run → hoàn tất (API mở PR, task → awaiting_review) hoặc fail.
 * Lỗi giữa chừng báo fail (queue tự retry/block, RUN-01). Luôn dọn workspace.
 */
export async function runJob(job: AgentJob, jobId: string, deps: RunDeps): Promise<void> {
  const started = await deps.api.transition(job.taskId, { event: 'start' });
  if (!started.ok) {
    deps.log(`task ${job.taskId}: start bị từ chối (${started.status}), bỏ job ${jobId}`);
    return;
  }
  deps.heartbeat.setRun(job.taskId);
  let run: RunContext;
  try {
    run = await deps.api.openRun(job.taskId);
  } catch (e) {
    deps.log(`task ${job.taskId}: không mở được run: ${errText(e)}`);
    deps.heartbeat.setRun(null);
    await deps.api.transition(job.taskId, { event: 'fail', reason: 'failed' });
    return;
  }

  const cancel = cancelSignal();
  const unwatch = deps.cancels?.watch(run.runId, () => cancel.fire());
  const sink = createEventSink({
    post: (events) => deps.api.postEvents(run.runId, events),
    flushMs: deps.flushMs,
    log: (m) => deps.log(`run ${run.runId}: ${m}`),
    secrets: deps.secrets,
    onCancel: () => cancel.fire(),
  });

  let dir: string | null = null;
  let result: RunResult | null = null;
  const checks: RunChecks = {};
  let outcome: RunOutcome = {
    status: 'failed',
    usage: { tokensIn: 0, tokensOut: 0 },
    costUsd: null,
  };
  try {
    if (deps.disk) {
      const d = await deps.disk();
      const pct = Math.round(d.usedPct);
      const verdict = diskVerdict(d.usedPct, deps.diskLimits ?? { warnPct: 80, refusePct: 90 });
      if (verdict === 'refuse') {
        deps.log(`task ${job.taskId}: đĩa workspace đầy ${pct}%, từ chối job`);
        throw new Error(
          `Đĩa workspace đầy ${pct}% (còn ${Math.round(d.freeBytes / 1e6)} MB), không chạy job. PM cần dọn đĩa VPS`,
        );
      }
      if (verdict === 'warn') {
        sink.push('info', `Cảnh báo: Đĩa workspace đã dùng ${pct}%`);
        deps.log(`cảnh báo: đĩa workspace ${pct}%`);
      }
    }
    dir = await createWorkspace(deps.workspacesDir, jobId);
    const access = await deps.api.repoAccess(job.taskId);
    sink.addSecret(access.token);
    sink.push('info', `clone ${access.cloneUrl}, branch ${access.branch}`);
    await prepareRepo({
      cloneUrl: access.cloneUrl,
      token: access.token,
      dir,
      branch: access.branch,
    });
    for (const note of run.notes) sink.push('info', note);
    if (run.skill) {
      // SKL-01: nạp đúng SHA đã ghim lúc mở run; repo skills đổi sau đó không ảnh hưởng run này.
      if (!access.skills) throw new Error('Run có skill nhưng API không cấp token repo skills');
      sink.addSecret(access.skills.token);
      const how = await mountSkill({
        dir,
        cloneUrl: access.skills.cloneUrl,
        token: access.skills.token,
        sha: run.skill.sha,
        name: run.skill.name,
      });
      const at = `${run.skill.name} ${run.skill.version} (${run.skill.sha.slice(0, 7)})`;
      sink.push(
        'info',
        how === 'mounted'
          ? `đã nạp skill ${at}`
          : `repo dự án có sẵn skill ${run.skill.name}, dùng bản đó`,
      );
    }
    // SKL-02: file yêu cầu + Q&A vào docs/requirements/ (runner tự commit) trước khi Claude chạy.
    const synced = await syncInputs({ dir, inputs: run.inputs, fetch: deps.fetch });
    if (synced.files > 0 || synced.questions > 0) {
      sink.push(
        'info',
        `đã đồng bộ ${synced.files} file yêu cầu, ${synced.questions} câu hỏi vào docs/requirements/${synced.committed ? '' : ' (không đổi)'}`,
      );
    }
    outcome = await deps.executor({ job, run, dir, sink, onCancel: (cb) => cancel.on(cb) });
    if (outcome.status === 'success') {
      const collected = await collectResult(dir);
      if (!collected.ok) {
        sink.push('error', collected.error);
        outcome = { ...outcome, status: 'failed' };
      } else {
        if (collected.files.length) {
          const uploads = await deps.api.requestUploads(
            run.runId,
            collected.files.map(({ path, type, size }) => ({ path, type, size })),
          );
          for (const u of uploads) {
            const f = collected.files.find((x) => x.path === u.path);
            if (f) await deps.api.putArtifact(u, await readFile(f.file));
          }
          sink.push('info', `đã upload ${uploads.length} artifact`);
        }
        if (await commitLeftovers({ dir, message: leftoverMessage(run.task.title) })) {
          sink.push('info', 'agent chưa commit hết, runner tự commit phần còn lại');
        }
        // SKL-06: CSS và ảnh chụp mock phải nằm trong branch trước khi push để PR có ảnh.
        if (MOCK_CHECK_SKILLS.includes(run.task.skill)) {
          const m = await checkMock(dir, deps.mock ?? defaultMockTools());
          checks.mockCheck = m;
          sink.push(
            'info',
            `kiểm mock: ${m.storiesCovered}/${m.storiesRequired} story có màn hình, ${m.screens} màn hình, ` +
              `chụp được ${m.shotsOk}/${m.shots} ảnh, ${m.rendered}/${m.diagrams} sơ đồ render được`,
          );
          if (
            await commitLeftovers({
              dir,
              message: 'docs(design): CSS và ảnh chụp mock UI (runner)',
            })
          ) {
            sink.push('info', 'đã commit CSS và ảnh chụp mock UI');
          }
        }
        await pushBranch({ dir, branch: access.branch, token: access.token });
        sink.push('info', `đã push ${access.branch}`);
        result = collected.result;
        if (STORY_CHECK_SKILLS.includes(run.task.skill)) {
          const storyCheck = await checkStories(dir);
          checks.storyCheck = storyCheck;
          sink.push(
            'info',
            `kiểm story: ${storyCheck.withAc}/${storyCheck.total} story có Given/When/Then`,
          );
        }
        if (DESIGN_CHECK_SKILLS.includes(run.task.skill)) {
          const d = await checkDesign(dir, deps.design ?? defaultDesignTools());
          checks.designCheck = d;
          const o = d.openapi;
          sink.push(
            'info',
            `kiểm thiết kế: ${d.rendered}/${d.diagrams} sơ đồ Mermaid render được, ` +
              (o.found
                ? `openapi.yaml ${o.errors} error, ${o.warnings} warning`
                : 'chưa có openapi.yaml'),
          );
        }
      }
    }
  } catch (e) {
    deps.log(`task ${job.taskId}: lỗi ${errText(e)}`);
    sink.push('error', errText(e));
    outcome = { ...outcome, status: 'failed' };
  } finally {
    unwatch?.();
    if (dir) await removeWorkspace(deps.workspacesDir, dir);
  }
  await sink.close();
  try {
    await deps.api.finishRun(run.runId, {
      exitStatus: outcome.status,
      tokensIn: outcome.usage.tokensIn,
      tokensOut: outcome.usage.tokensOut,
      costUsd: outcome.costUsd,
    });
  } catch (e) {
    deps.log(`run ${run.runId}: không đóng được run: ${errText(e)}`);
  }
  deps.heartbeat.setRun(null);
  if (outcome.status === 'success' && result) {
    try {
      const c = await deps.api.completeRun(run.runId, result, checks);
      deps.log(`task ${job.taskId}: hoàn tất → ${c.taskStatus}, PR ${c.prUrl ?? '(không có)'}`);
      return;
    } catch (e) {
      deps.log(`run ${run.runId}: không hoàn tất được: ${errText(e)}`);
    }
  }
  const reason = outcome.status === 'success' ? 'failed' : outcome.status;
  const end = await deps.api.transition(job.taskId, { event: 'fail', reason });
  deps.log(`task ${job.taskId}: fail(${reason}) → ${end.status}`);
}

/** Message cho commit runner tự tạo: dòng đầu của tiêu đề task, gọn trong header ≤ 100 ký tự. */
function leftoverMessage(title: string): string {
  const first = title.split('\n')[0]?.trim() || 'thay đổi còn lại';
  return `chore(agent): ${first.slice(0, 80)}`;
}
