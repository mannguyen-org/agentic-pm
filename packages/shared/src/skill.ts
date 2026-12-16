/**
 * Skill (SKL-01, design 9): mỗi skill là thư mục `skills/<tên>/` trong repo agentic-pm-skills,
 * có SKILL.md (frontmatter name/description/version), CHANGELOG.md, templates/, scripts/, evals/.
 * Runner nạp skill theo git SHA mà API ghim lúc mở run, nên đổi version không ảnh hưởng run đang chạy.
 */
import { z } from 'zod';

/** Thư mục chứa skill trong repo skills. */
export const SKILLS_DIR = 'skills';

/** Tên thư mục skill: chữ thường, số, gạch ngang; `_` đầu cho skill mẫu (không giao cho task). */
export const SKILL_NAME_RE = /^_?[a-z0-9][a-z0-9-]{0,62}$/;

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export const semverSchema = z.string().regex(SEMVER_RE, 'version phải theo semver (vd. 1.2.0)');

/** So sánh semver: -1, 0, 1. Bản pre-release nhỏ hơn bản chính cùng số. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = SEMVER_RE.exec(a);
  const pb = SEMVER_RE.exec(b);
  if (!pa || !pb) throw new Error(`Không phải semver: ${!pa ? a : b}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  const ra = pa[4];
  const rb = pb[4];
  if (ra === rb) return 0;
  if (ra === undefined) return 1;
  if (rb === undefined) return -1;
  const xa = ra.split('.');
  const xb = rb.split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    const u = xa[i];
    const v = xb[i];
    if (u === undefined) return -1;
    if (v === undefined) return 1;
    if (u === v) continue;
    const nu = /^\d+$/.test(u);
    const nv = /^\d+$/.test(v);
    if (nu && nv) return Number(u) > Number(v) ? 1 : -1;
    if (nu !== nv) return nu ? -1 : 1;
    return u > v ? 1 : -1;
  }
  return 0;
}

export interface SkillManifest {
  name: string;
  description: string;
  version: string;
}

export type ParseSkillResult =
  { ok: true; manifest: SkillManifest; body: string } | { ok: false; error: string };

const manifestSchema = z.object({
  name: z.string().regex(SKILL_NAME_RE, 'name không hợp lệ (chữ thường, số, gạch ngang)'),
  description: z.string().min(1, 'thiếu description'),
  version: semverSchema,
});

const unquote = (v: string) => {
  const t = v.trim();
  return t.length >= 2 && (t[0] === '"' || t[0] === "'") && t.at(-1) === t[0] ? t.slice(1, -1) : t;
};

/** Đọc frontmatter `--- key: value ---` của SKILL.md (chỉ khoá phẳng, không cần thư viện YAML). */
export function parseSkillManifest(md: string, expectName?: string): ParseSkillResult {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(md);
  if (!m) return { ok: false, error: 'SKILL.md thiếu frontmatter (--- ... ---)' };
  const fields: Record<string, string> = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1]) fields[kv[1]] = unquote(kv[2] ?? '');
  }
  const r = manifestSchema.safeParse({
    name: fields['name'],
    description: fields['description'],
    version: fields['version'],
  });
  if (!r.success) {
    const issue = r.error.issues[0];
    const key = String(issue?.path[0] ?? '');
    const msg = issue?.message ?? 'sai';
    return { ok: false, error: `SKILL.md: ${msg.includes(key) ? msg : `${key}: ${msg}`}` };
  }
  if (expectName !== undefined && r.data.name !== expectName) {
    return {
      ok: false,
      error: `name trong frontmatter (${r.data.name}) khác tên thư mục (${expectName})`,
    };
  }
  return { ok: true, manifest: r.data, body: m[2] ?? '' };
}

/** Skill API đã ghim cho một run: runner nạp đúng SHA này. */
export const skillPinSchema = z
  .object({
    name: z.string().regex(SKILL_NAME_RE),
    version: semverSchema,
    sha: z.string().regex(/^[0-9a-f]{40}$/, 'sha phải là 40 ký tự hex'),
  })
  .strict();
export type SkillPin = z.infer<typeof skillPinSchema>;

/** Đường dẫn tương đối an toàn (không tuyệt đối, không `..`). */
const relPath = z
  .string()
  .min(1)
  .refine(
    (p) => !p.startsWith('/') && !p.includes('\\') && !p.split('/').includes('..'),
    'đường dẫn phải tương đối, không chứa ..',
  );

/** Một ca eval: `skills/<tên>/evals/<id>.json`. Chạy eval bằng Claude để sau (SKL-02+). */
export const skillEvalSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
    description: z.string().min(1),
    input: z
      .object({
        /** Mô tả task đưa cho agent. */
        task: z.string().min(1),
        /** File mẫu đặt vào repo dự án trước khi chạy. */
        files: z.record(relPath, z.string()).default({}),
      })
      .strict(),
    /** Tiêu chí chấm, trọng số 1–5. */
    criteria: z
      .array(
        z
          .object({
            id: z.string().min(1),
            text: z.string().min(1),
            weight: z.number().int().min(1).max(5),
          })
          .strict(),
      )
      .min(1),
    /** Tỉ lệ điểm tối thiểu để đạt (0–1). */
    passScore: z.number().min(0).max(1),
  })
  .strict();
export type SkillEval = z.infer<typeof skillEvalSchema>;
