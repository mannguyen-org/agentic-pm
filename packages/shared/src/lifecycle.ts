/**
 * Vòng đời dự án: 8 phase, 7 gate (design mục 4) và agent profile mặc định (design mục 1.3).
 * Đây là "mẫu phase" (DB-01): API-03 dùng nó để sinh phase + gate khi tạo dự án,
 * seed dùng AGENT_PROFILE_DEFAULTS để tạo bảng agent_profile.
 */

export const PHASE_CODES = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'] as const;
export type PhaseCode = (typeof PHASE_CODES)[number];

export const GATE_CODES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'] as const;
export type GateCode = (typeof GATE_CODES)[number];

export const AGENT_ROLES = [
  'analyst',
  'ba',
  'architect',
  'designer',
  'developer',
  'reviewer',
  'tester',
  'security',
  'sre',
  'release',
  'reporter',
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export interface PhaseStep {
  role: AgentRole;
  skill: string;
}

export interface PhaseTemplate {
  code: PhaseCode;
  name: string;
  gate: GateCode | null;
  steps: readonly PhaseStep[];
}

export const PHASE_TEMPLATES: readonly PhaseTemplate[] = [
  { code: 'P0', name: 'Intake', gate: 'G1', steps: [{ role: 'analyst', skill: 'req-clarify' }] },
  { code: 'P1', name: 'Khởi động', gate: 'G2', steps: [{ role: 'ba', skill: 'kickoff-docs' }] },
  {
    code: 'P2',
    name: 'Thiết kế',
    gate: 'G3',
    steps: [
      { role: 'architect', skill: 'system-design' },
      { role: 'designer', skill: 'ui-design' },
      { role: 'security', skill: 'threat-model' },
    ],
  },
  {
    code: 'P3',
    name: 'Implement',
    gate: 'G4',
    steps: [
      { role: 'developer', skill: 'tdd-implement' },
      { role: 'reviewer', skill: 'code-review' },
    ],
  },
  {
    code: 'P4',
    name: 'Kiểm thử',
    gate: 'G5',
    steps: [
      { role: 'tester', skill: 'test-automation' },
      { role: 'tester', skill: 'perf-test' },
    ],
  },
  {
    code: 'P5',
    name: 'Bảo mật & Vận hành',
    gate: 'G6',
    steps: [
      { role: 'security', skill: 'security-review' },
      { role: 'sre', skill: 'ops-readiness' },
    ],
  },
  { code: 'P6', name: 'Phát hành', gate: 'G7', steps: [{ role: 'release', skill: 'release' }] },
  {
    code: 'P7',
    name: 'Vận hành',
    gate: null,
    steps: [
      { role: 'sre', skill: 'ops-monitor' },
      { role: 'reporter', skill: 'ops-monitor' },
    ],
  },
];

export interface GateChecklist {
  name: string;
  items: readonly string[];
}

export const GATE_CHECKLISTS: Readonly<Record<GateCode, GateChecklist>> = {
  G1: {
    name: 'Yêu cầu',
    items: [
      'Không còn câu hỏi blocking',
      'Phạm vi in/out rõ ràng',
      'Có NFR (hiệu năng, bảo mật, khả dụng)',
      'Có tiêu chí nghiệm thu ở mức tổng quát',
    ],
  },
  G2: {
    name: 'Tài liệu',
    items: [
      'Mỗi story có acceptance criteria dạng Given/When/Then',
      'Có ước lượng và milestone',
      'Có risk register với owner',
      'PRD đã được khách xác nhận (nếu cần)',
    ],
  },
  G3: {
    name: 'Thiết kế',
    items: [
      'C4 + ERD + OpenAPI nhất quán với nhau',
      'Mock UI phủ toàn bộ story',
      'ADR cho các quyết định lớn',
      'Threat model không còn rủi ro High chưa có biện pháp',
    ],
  },
  G4: {
    name: 'Code',
    items: [
      'CI xanh',
      'Coverage ≥ 80% ở code mới',
      'Reviewer agent không còn comment mức blocker',
      'Preview deployment chạy được',
    ],
  },
  G5: {
    name: 'Chất lượng',
    items: ['E2E pass 100% luồng chính', 'Không còn bug Critical/High', 'Kết quả k6 đạt NFR'],
  },
  G6: {
    name: 'Go/No-Go',
    items: [
      '0 lỗ hổng Critical/High chưa xử lý (hoặc có exception được ký)',
      'Backup + restore đã thử',
      'Alert hoạt động',
      'Có runbook và rollback plan',
    ],
  },
  G7: {
    name: 'Live',
    items: ['Smoke test production pass', 'Error rate và uptime ổn định 24h', 'Bàn giao tài liệu'],
  },
};

export function gateOfPhase(phase: PhaseCode): GateCode | null {
  return PHASE_TEMPLATES.find((p) => p.code === phase)?.gate ?? null;
}

export function phaseOfGate(gate: GateCode): PhaseCode {
  const phase = PHASE_TEMPLATES.find((p) => p.gate === gate);
  if (!phase) throw new Error(`Gate không thuộc phase nào: ${gate}`);
  return phase.code;
}

export interface AgentProfileDefault {
  role: AgentRole;
  name: string;
  model: string;
  allowedTools: readonly string[];
  maxTurns: number;
  /** Ngân sách token cho một lần chạy. */
  budgetTokens: number;
}

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';
const DOCS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'] as const;
const CODE = [...DOCS, 'Bash'] as const;

/** Giá trị khởi đầu, PM chỉnh trong Settings sau (model theo design 1.3). */
export const AGENT_PROFILE_DEFAULTS: readonly AgentProfileDefault[] = [
  {
    role: 'analyst',
    name: 'Analyst',
    model: OPUS,
    allowedTools: DOCS,
    maxTurns: 40,
    budgetTokens: 400_000,
  },
  {
    role: 'ba',
    name: 'Business Analyst',
    model: OPUS,
    allowedTools: DOCS,
    maxTurns: 60,
    budgetTokens: 600_000,
  },
  {
    role: 'architect',
    name: 'Architect',
    model: OPUS,
    allowedTools: DOCS,
    maxTurns: 60,
    budgetTokens: 600_000,
  },
  {
    role: 'designer',
    name: 'UI/UX Designer',
    model: SONNET,
    allowedTools: DOCS,
    maxTurns: 80,
    budgetTokens: 800_000,
  },
  {
    role: 'developer',
    name: 'Developer',
    model: SONNET,
    allowedTools: CODE,
    maxTurns: 150,
    budgetTokens: 1_500_000,
  },
  {
    role: 'reviewer',
    name: 'Reviewer',
    model: OPUS,
    allowedTools: ['Read', 'Glob', 'Grep', 'Bash'],
    maxTurns: 40,
    budgetTokens: 400_000,
  },
  {
    role: 'tester',
    name: 'Tester',
    model: SONNET,
    allowedTools: CODE,
    maxTurns: 120,
    budgetTokens: 1_000_000,
  },
  {
    role: 'security',
    name: 'Security',
    model: OPUS,
    allowedTools: CODE,
    maxTurns: 60,
    budgetTokens: 600_000,
  },
  {
    role: 'sre',
    name: 'SRE / DevOps',
    model: SONNET,
    allowedTools: CODE,
    maxTurns: 60,
    budgetTokens: 500_000,
  },
  {
    role: 'release',
    name: 'Release',
    model: SONNET,
    allowedTools: CODE,
    maxTurns: 40,
    budgetTokens: 300_000,
  },
  {
    role: 'reporter',
    name: 'Reporter',
    model: HAIKU,
    allowedTools: ['Read'],
    maxTurns: 10,
    budgetTokens: 100_000,
  },
];
