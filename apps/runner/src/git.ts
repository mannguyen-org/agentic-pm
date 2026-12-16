import { execFile } from 'node:child_process';
import { appendFile, cp, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AGENT_DIR, ARTIFACTS_DIR, SKILLS_DIR } from '@agentic-pm/shared';

const exec = promisify(execFile);

export class GitError extends Error {
  override readonly name = 'GitError';
}

/**
 * Token đi qua biến môi trường GIT_CONFIG_* (git ≥ 2.31): không nằm trong tham số dòng lệnh
 * (ps), không ghi vào .git/config, không lọt vào URL remote.
 */
export function gitAuthEnv(token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    GIT_TERMINAL_PROMPT: '0',
  };
}

/** Chạy git bằng execFile (không qua shell). Lỗi: GitError đã che token. */
export async function runGit(
  args: string[],
  opts: { cwd?: string; token?: string } = {},
): Promise<string> {
  try {
    const { stdout } = await exec('git', args, {
      cwd: opts.cwd,
      env: {
        ...process.env,
        ...(opts.token ? gitAuthEnv(opts.token) : { GIT_TERMINAL_PROMPT: '0' }),
      },
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout;
  } catch (e) {
    // execFile luôn trả Error kèm stderr (string).
    const err = e as Error & { stderr: string };
    const raw = `${err.message}\n${err.stderr}`;
    const safe = opts.token ? raw.split(opts.token).join('***') : raw;
    throw new GitError(`git ${args[0] ?? ''} lỗi: ${safe.trim().slice(0, 1000)}`);
  }
}

/** Thư mục skill trong workspace (Claude Code đọc skill ở đây). */
const SKILL_MOUNT = '.claude/skills';

/** Tác giả commit của agent. */
const BOT_NAME = 'agentic-pm-bot';
const BOT_EMAIL = 'agentic-pm-bot@users.noreply.github.com';

/**
 * Clone repo vào `dir` rồi đứng trên `branch`. Branch đã có trên remote (rework) thì checkout
 * branch đó, chưa có thì tạo mới từ nhánh mặc định.
 */
export async function prepareRepo(o: {
  cloneUrl: string;
  token: string;
  dir: string;
  branch: string;
}): Promise<{ existed: boolean }> {
  await runGit(['clone', '--depth', '50', o.cloneUrl, o.dir], { token: o.token });
  const heads = await runGit(['ls-remote', '--heads', 'origin', o.branch], {
    cwd: o.dir,
    token: o.token,
  });
  const existed = heads.trim().length > 0;
  if (existed) {
    await runGit(
      [
        'fetch',
        '--depth',
        '50',
        'origin',
        `+refs/heads/${o.branch}:refs/remotes/origin/${o.branch}`,
      ],
      { cwd: o.dir, token: o.token },
    );
    await runGit(['checkout', '-b', o.branch, `origin/${o.branch}`], { cwd: o.dir });
  } else {
    await runGit(['checkout', '-b', o.branch], { cwd: o.dir });
  }
  await runGit(['config', 'user.name', BOT_NAME], { cwd: o.dir });
  await runGit(['config', 'user.email', BOT_EMAIL], { cwd: o.dir });
  // RUN-04: .agent/ (prompt, result.json, artifact) không bao giờ vào commit.
  await mkdir(join(o.dir, '.git', 'info'), { recursive: true });
  // SKL-01: skill runner nạp vào .claude/skills/ cũng không vào commit.
  await appendFile(join(o.dir, '.git', 'info', 'exclude'), `\n/${AGENT_DIR}/\n/${SKILL_MOUNT}/\n`);
  // RUN-05: tạo sẵn chỗ để artifact, agent không cần (và không được) chạy mkdir.
  await mkdir(join(o.dir, ARTIFACTS_DIR), { recursive: true });
  return { existed };
}

export async function pushBranch(o: { dir: string; branch: string; token: string }): Promise<void> {
  await runGit(['push', '-u', 'origin', o.branch], { cwd: o.dir, token: o.token });
}

/**
 * RUN-05: lưới an toàn khi agent không commit được (thiếu quyền, quên). Commit mọi thay đổi
 * còn lại trong working tree (.agent/ đã exclude). Trả true nếu đã tạo commit.
 */
export async function commitLeftovers(o: { dir: string; message: string }): Promise<boolean> {
  const status = await runGit(['status', '--porcelain'], { cwd: o.dir });
  if (status.trim() === '') return false;
  await runGit(['add', '-A'], { cwd: o.dir });
  await runGit(['commit', '-q', '-m', o.message], { cwd: o.dir });
  return true;
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/**
 * SKL-01: nạp `skills/<name>/` của repo skills tại đúng `sha` (API đã ghim) vào
 * `.claude/skills/<name>/`. Fetch theo SHA vào repo tạm trong `.git/` rồi chép sang, dọn repo tạm.
 * Repo dự án đã track `.claude/skills/<name>` thì giữ bản của dự án ('project').
 */
export async function mountSkill(o: {
  dir: string;
  cloneUrl: string;
  token: string;
  sha: string;
  name: string;
}): Promise<'mounted' | 'project'> {
  const target = join(o.dir, SKILL_MOUNT, o.name);
  const tracked = await runGit(['ls-files', '--', `${SKILL_MOUNT}/${o.name}`], { cwd: o.dir });
  if (tracked.trim() !== '') return 'project';
  const tmp = join(o.dir, '.git', 'apm-skills');
  try {
    await runGit(['init', '-q', tmp]);
    await runGit(['fetch', '-q', '--depth', '1', o.cloneUrl, o.sha], { cwd: tmp, token: o.token });
    await runGit(['checkout', '-q', '--detach', 'FETCH_HEAD'], { cwd: tmp });
    const src = join(tmp, SKILLS_DIR, o.name);
    if (!(await exists(src))) {
      throw new GitError(`Commit ${o.sha.slice(0, 7)} không có ${SKILLS_DIR}/${o.name}`);
    }
    await rm(target, { recursive: true, force: true });
    await mkdir(join(o.dir, SKILL_MOUNT), { recursive: true });
    await cp(src, target, { recursive: true });
    return 'mounted';
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
