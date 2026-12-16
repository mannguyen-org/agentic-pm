/** Repo git bare cục bộ đóng vai GitHub trong test (không cần mạng, không cần token thật). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export interface RemoteFixture {
  root: string;
  /** URL file:// của repo bare. */
  url: string;
  /** Các branch đang có trên "remote". */
  branches(): string[];
  /** Các file trên một branch của "remote". */
  files(branch: string): string[];
  /** Tạo sẵn một branch có thêm 1 commit (mô phỏng rework). */
  addBranch(name: string, file: string): void;
  /** Commit các file (đường dẫn → nội dung) lên main, trả SHA (SKL-01: repo skills). */
  commit(files: Record<string, string>): string;
  cleanup(): void;
}

const git = (args: string[], cwd?: string) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });

export function createRemote(): RemoteFixture {
  const root = mkdtempSync(join(tmpdir(), 'apm-remote-'));
  const bare = join(root, 'remote.git');
  git(['init', '--bare', '--initial-branch=main', bare]);
  const seed = join(root, 'seed');
  git(['clone', bare, seed]);
  writeFileSync(join(seed, 'README.md'), '# sandbox\n');
  git(['add', '.'], seed);
  git(['commit', '-m', 'init'], seed);
  git(['push', 'origin', 'HEAD:main'], seed);
  // Như GitHub: cho fetch theo SHA (runner ghim skill theo commit).
  git(['config', 'uploadpack.allowAnySHA1InWant', 'true'], bare);
  return {
    root,
    url: `file://${bare}`,
    branches: () =>
      git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], bare)
        .split('\n')
        .filter(Boolean),
    files: (branch) =>
      git(['ls-tree', '-r', '--name-only', branch], bare).split('\n').filter(Boolean),
    addBranch(name, file) {
      git(['checkout', '-b', name], seed);
      writeFileSync(join(seed, file), 'rework\n');
      git(['add', '.'], seed);
      git(['commit', '-m', `on ${name}`], seed);
      git(['push', 'origin', name], seed);
      git(['checkout', 'main'], seed);
    },
    commit(files) {
      for (const [p, body] of Object.entries(files)) {
        mkdirSync(dirname(join(seed, p)), { recursive: true });
        writeFileSync(join(seed, p), body);
      }
      git(['add', '.'], seed);
      git(['commit', '-m', `update ${Object.keys(files).join(', ')}`], seed);
      git(['push', 'origin', 'HEAD:main'], seed);
      return git(['rev-parse', 'HEAD'], seed).trim();
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
