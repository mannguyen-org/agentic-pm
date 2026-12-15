/**
 * RUN-03 smoke (DoD): chạy một task mẫu bằng Claude Code thật trên repo sandbox, log hiện realtime
 * trên terminal. Push branch agent/smoke-claude-<ts>, kiểm tra trên remote rồi xoá. Không in token.
 *
 *   GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY_PATH=~/keys/agentic-pm-bot.pem \
 *   CLAUDE_CODE_OAUTH_TOKEN=...   # hoặc ANTHROPIC_API_KEY=...
 *     pnpm --filter @agentic-pm/runner smoke:claude -- --repo agentic-pm-sandbox
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepoTokenProvider } from '@agentic-pm/github-app';
import type { AgentJob, RunContext } from '@agentic-pm/shared';
import type { ClaudeAuth } from './config.js';
import { claudeExecutor } from './executor.js';
import { prepareRepo, pushBranch, runGit } from './git.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadKey(): string {
  const b64 = process.env['GITHUB_APP_PRIVATE_KEY_B64'];
  if (b64) return Buffer.from(b64, 'base64').toString('utf8');
  const path = process.env['GITHUB_APP_PRIVATE_KEY_PATH'];
  if (path) return readFileSync(path.replace(/^~(?=\/)/, homedir()), 'utf8');
  throw new Error('Cần GITHUB_APP_PRIVATE_KEY_PATH hoặc GITHUB_APP_PRIVATE_KEY_B64');
}

function claudeAuth(): ClaudeAuth {
  const oauth = process.env['CLAUDE_CODE_OAUTH_TOKEN'];
  const key = process.env['ANTHROPIC_API_KEY'];
  if (oauth && key) {
    throw new Error('Chỉ đặt một trong CLAUDE_CODE_OAUTH_TOKEN hoặc ANTHROPIC_API_KEY');
  }
  if (oauth) return { kind: 'oauth', value: oauth };
  if (key) return { kind: 'api_key', value: key };
  throw new Error('Cần CLAUDE_CODE_OAUTH_TOKEN (subscription) hoặc ANTHROPIC_API_KEY');
}

async function main(): Promise<number> {
  const appId = process.env['GITHUB_APP_ID'];
  const org = process.env['GITHUB_ORG'] ?? 'mannguyen-org';
  const repo = arg('repo') ?? 'agentic-pm-sandbox';
  const model = arg('model') ?? 'sonnet';
  if (!appId) throw new Error('Cần GITHUB_APP_ID');
  const auth = claudeAuth();

  const provider = createRepoTokenProvider({ appId, privateKeyPem: loadKey(), org });
  const { token } = await provider.getRepoToken(repo, { contents: 'write' });
  const taskId = randomUUID();
  const branch = `agent/smoke-claude-${Date.now()}`;
  const root = await mkdtemp(join(tmpdir(), 'runner-smoke-claude-'));
  const dir = join(root, 'ws');
  const job: AgentJob = {
    taskId,
    projectId: randomUUID(),
    attempt: 1,
    agentRole: 'analyst',
    skill: 'smoke',
    model,
    budget: { maxTokens: 300_000, projectRemaining: null },
    timeoutMin: 10,
    rework: false,
    feedback: '',
  };
  const run: RunContext = {
    runId: randomUUID(),
    profile: {
      role: 'analyst',
      name: 'Analyst',
      model,
      systemPrompt: 'Bạn là Analyst của Agentic PM Studio. Trả lời ngắn gọn bằng tiếng Việt.',
      allowedTools: [],
      maxTurns: 15,
    },
    task: {
      id: taskId,
      title: 'Smoke RUN-03: tóm tắt repo',
      description:
        'Đọc README.md (nếu có) và cấu trúc thư mục gốc. Ghi docs/smoke-run03.md gồm 3 gạch đầu dòng tóm tắt repo, rồi commit với message "docs: RUN-03 smoke".',
      skill: 'smoke',
      phase: 'P0',
      projectName: `${org}/${repo}`,
      inputRefs: [],
      dueDate: null,
    },
    rework: false,
    attempt: 1,
    feedback: '',
  };

  const t0 = Date.now();
  const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`.padStart(8);
  const hide = (s: string) => [token, auth.value].reduce((acc, v) => acc.split(v).join('***'), s);
  let fail = 0;
  try {
    await prepareRepo({ cloneUrl: `https://github.com/${org}/${repo}.git`, token, dir, branch });
    console.log(`PASS  clone ${org}/${repo}, branch ${branch}, Claude (${auth.kind}, ${model})`);
    const out = await claudeExecutor({ bin: process.env['CLAUDE_BIN'] ?? 'claude', auth })({
      job,
      run,
      dir,
      sink: {
        push: (kind, text) =>
          console.log(`${stamp()} ${kind.padEnd(11)} ${hide(text).slice(0, 300)}`),
      },
      onCancel: () => undefined,
    });
    const cost = out.costUsd === null ? '?' : `$${out.costUsd.toFixed(4)}`;
    console.log(
      `${out.status === 'success' ? 'PASS' : 'FAIL'}  Claude: ${out.status}, token ${out.usage.tokensIn} vào / ${out.usage.tokensOut} ra, ${cost}`,
    );
    if (out.status !== 'success') return 1;
    const log = await runGit(['log', '--oneline', '-1'], { cwd: dir });
    console.log(`INFO  commit của agent: ${log.trim()}`);
    await pushBranch({ dir, branch, token });
    const heads = await runGit(['ls-remote', '--heads', 'origin', branch], { cwd: dir, token });
    if (heads.includes(`refs/heads/${branch}`)) {
      console.log(`PASS  branch ${branch} có trên remote`);
    } else {
      console.log(`FAIL  không thấy ${branch} trên remote`);
      fail = 1;
    }
  } finally {
    await runGit(['push', 'origin', '--delete', branch], { cwd: dir, token }).then(
      () => console.log(`PASS  đã xoá ${branch} trên remote`),
      () => console.log(`INFO  không xoá được ${branch} (có thể chưa push)`),
    );
    await rm(root, { recursive: true, force: true });
  }
  return fail;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
