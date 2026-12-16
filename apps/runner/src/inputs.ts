import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  ORIGINAL_DIR,
  QA_FILE,
  renderQaMarkdown,
  REQUIREMENTS_DIR,
  type RunInputs,
} from '@agentic-pm/shared';
import { runGit } from './git.js';

type FetchFn = (url: string) => Promise<Response>;

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** URL ký sẵn có chữ ký trong query: chỉ giữ host + path khi báo lỗi. */
const safeUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.host}${x.pathname}`;
  } catch {
    return '(URL không hợp lệ)';
  }
};

async function sameContent(path: string, body: Buffer | string): Promise<boolean> {
  try {
    return (await readFile(path)).equals(Buffer.from(body));
  } catch {
    return false;
  }
}

/**
 * SKL-02: tải file yêu cầu (kiểm sha256) vào ORIGINAL_DIR, ghi QA_FILE, rồi runner tự commit
 * để agent làm việc trên repo sạch. Tải hết và kiểm xong mới ghi: file nào sai thì không ghi gì.
 */
export async function syncInputs(o: {
  dir: string;
  inputs: RunInputs;
  fetch?: FetchFn | undefined;
}): Promise<{ files: number; questions: number; committed: boolean }> {
  const { requirementFiles: files, questions } = o.inputs;
  if (files.length === 0 && questions.length === 0) {
    return { files: 0, questions: 0, committed: false };
  }
  const fetchFn: FetchFn = o.fetch ?? ((url) => fetch(url));

  const bodies: Array<{ path: string; body: Buffer }> = [];
  for (const f of files) {
    const res = await fetchFn(f.url);
    if (!res.ok) {
      throw new Error(`Tải file yêu cầu ${f.filename} lỗi ${res.status} (${safeUrl(f.url)})`);
    }
    const body = Buffer.from(await res.arrayBuffer());
    if (sha256(body) !== f.sha256) {
      throw new Error(`File yêu cầu ${f.filename} tải về không khớp sha256, không dùng`);
    }
    bodies.push({ path: `${ORIGINAL_DIR}/${f.path}`, body });
  }

  const writes: Array<{ path: string; body: Buffer | string }> = [...bodies];
  if (questions.length > 0) writes.push({ path: QA_FILE, body: renderQaMarkdown(questions) });
  for (const w of writes) {
    const abs = join(o.dir, w.path);
    if (await sameContent(abs, w.body)) continue;
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, w.body);
  }

  const status = await runGit(['status', '--porcelain', '--', REQUIREMENTS_DIR], { cwd: o.dir });
  let committed = false;
  if (status.trim() !== '') {
    await runGit(['add', '--', ...writes.map((w) => w.path)], { cwd: o.dir });
    await runGit(
      [
        'commit',
        '-q',
        '-m',
        `chore(inputs): đồng bộ yêu cầu và Q&A (${files.length} file, ${questions.length} câu hỏi)`,
      ],
      { cwd: o.dir },
    );
    committed = true;
  }
  return { files: files.length, questions: questions.length, committed };
}
