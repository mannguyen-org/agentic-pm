import { AGENT_ROLES, GATE_CHECKLISTS, PHASE_TEMPLATES } from './lifecycle.js';

/**
 * GH-03: quy ước repo GitHub của mỗi dự án (sinh từ repo template `project-template`).
 * Dùng chung cho API (bootstrap) và Console (hiển thị).
 */

/** Tên job CI trong repo template; branch protection đòi check này xanh. */
export const REQUIRED_CHECK = 'ci';

/** Login GitHub: chữ/số/gạch nối, không bắt đầu hay kết thúc bằng gạch nối, ≤ 39 ký tự. */
export const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

const PROJECT_CODE_RE = /^[A-Z][A-Z0-9-]{1,31}$/;

/** Repo của dự án = code viết thường (SHOP-ABC → shop-abc). */
export function projectRepoName(code: string): string {
  if (!PROJECT_CODE_RE.test(code)) throw new Error(`Code dự án không hợp lệ: ${code}`);
  return code.toLowerCase();
}

export interface RepoLabel {
  name: string;
  /** Hex 6 ký tự, không có `#` (định dạng GitHub). */
  color: string;
  description: string;
}

export const PROJECT_LABELS: readonly RepoLabel[] = [
  ...PHASE_TEMPLATES.map((p) => ({
    name: `phase/${p.code}`,
    color: '1d76db',
    description: `Phase ${p.code}: ${p.name}`,
  })),
  ...Object.entries(GATE_CHECKLISTS).map(([g, c]) => ({
    name: `gate/${g}`,
    color: 'fbca04',
    description: `Gate ${g} (${c.name}): cần PM duyệt`,
  })),
  ...AGENT_ROLES.map((r) => ({
    name: `role/${r}`,
    color: 'c5def5',
    description: `Việc của agent ${r}`,
  })),
  { name: 'agent', color: '5319e7', description: 'PR/issue do agent tạo' },
  { name: 'blocking', color: 'b60205', description: 'Chặn tiến độ, cần PM xử lý' },
];

/** Nội dung `.github/CODEOWNERS`: mọi file do PM duyệt. */
export function codeownersFile(login: string): string {
  if (!GITHUB_LOGIN_RE.test(login)) throw new Error(`Login GitHub không hợp lệ: ${login}`);
  return `# Sinh bởi Agentic PM (GH-03). PM duyệt mọi thay đổi.\n* @${login}\n`;
}
