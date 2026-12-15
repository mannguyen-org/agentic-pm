import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  ARTIFACT_LIMITS,
  ARTIFACTS_DIR,
  type ArtifactType,
  parseRunResult,
  RESULT_FILE,
  type RunResult,
} from '@agentic-pm/shared';

export interface CollectedArtifact {
  path: string;
  type: ArtifactType;
  size: number;
  /** Đường dẫn tuyệt đối trong workspace. */
  file: string;
}

export type Collected =
  { ok: true; result: RunResult; files: CollectedArtifact[] } | { ok: false; error: string };

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * RUN-04: đọc `.agent/result.json` và các artifact agent khai báo (3a). Chỉ nhận file thường nằm
 * thật trong `.agent/artifacts/` (không theo symlink ra ngoài), đúng giới hạn dung lượng.
 */
export async function collectResult(dir: string): Promise<Collected> {
  let raw: string;
  try {
    raw = await readFile(join(dir, RESULT_FILE), 'utf8');
  } catch (e) {
    if (isMissing(e)) return { ok: false, error: `Agent chưa ghi ${RESULT_FILE}` };
    throw e;
  }
  const parsed = parseRunResult(raw);
  if (!parsed.ok) return parsed;

  const files: CollectedArtifact[] = [];
  let total = 0;
  if (parsed.result.artifacts.length) {
    let root: string;
    try {
      root = await realpath(join(dir, ARTIFACTS_DIR));
    } catch (e) {
      if (isMissing(e)) return { ok: false, error: `Thiếu thư mục ${ARTIFACTS_DIR}` };
      throw e;
    }
    for (const a of parsed.result.artifacts) {
      const file = join(dir, ARTIFACTS_DIR, a.path);
      const st = await lstat(file).catch((e: unknown) => {
        if (isMissing(e)) return null;
        throw e;
      });
      if (!st) return { ok: false, error: `Thiếu artifact ${a.path}` };
      if (!st.isFile() || !(await realpath(file)).startsWith(root + sep)) {
        return {
          ok: false,
          error: `Artifact ${a.path} không phải file thường trong ${ARTIFACTS_DIR}`,
        };
      }
      if (st.size === 0) return { ok: false, error: `Artifact ${a.path} rỗng` };
      if (st.size > ARTIFACT_LIMITS.maxFileBytes) {
        return { ok: false, error: `Artifact ${a.path} vượt ${ARTIFACT_LIMITS.maxFileBytes} byte` };
      }
      total += st.size;
      files.push({ path: a.path, type: a.type, size: st.size, file });
    }
    if (total > ARTIFACT_LIMITS.maxTotalBytes) {
      return { ok: false, error: `Tổng artifact vượt ${ARTIFACT_LIMITS.maxTotalBytes} byte` };
    }
  }
  return { ok: true, result: parsed.result, files };
}
