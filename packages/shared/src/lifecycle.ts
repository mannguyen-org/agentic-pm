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
  /** Tiêu đề task sinh ra (API-05). */
  title: string;
  /** Đầu vào của agent (design 4.1), lưu vào task.input_refs. */
  inputs: readonly string[];
  /** Bước trong cùng phase phải approved trước (`role:skill`). */
  after?: readonly string[];
}

export interface PhaseTemplate {
  code: PhaseCode;
  name: string;
  gate: GateCode | null;
  steps: readonly PhaseStep[];
}

/** Mẫu phase (lựa chọn 1a của API-05: hằng số TypeScript thay cho YAML). */
export const PHASE_TEMPLATES: readonly PhaseTemplate[] = [
  {
    code: 'P0',
    name: 'Intake',
    gate: 'G1',
    steps: [
      {
        role: 'analyst',
        skill: 'req-clarify',
        title: 'Phân tích yêu cầu và lập danh sách câu hỏi',
        inputs: ['File yêu cầu', 'Email', 'Ghi chú meeting'],
      },
    ],
  },
  {
    code: 'P1',
    name: 'Khởi động',
    gate: 'G2',
    steps: [
      {
        role: 'ba',
        skill: 'kickoff-docs',
        title: 'Viết Project Charter, PRD/SRS, user story',
        inputs: ['Requirement Baseline v1'],
      },
    ],
  },
  {
    code: 'P2',
    name: 'Thiết kế',
    gate: 'G3',
    steps: [
      {
        role: 'architect',
        skill: 'system-design',
        title: 'Thiết kế hệ thống (C4, ERD, ADR, OpenAPI)',
        inputs: ['PRD', 'NFR'],
      },
      {
        role: 'designer',
        skill: 'ui-design',
        title: 'Thiết kế UI/UX và mock toàn bộ màn hình',
        inputs: ['User story', 'Persona'],
      },
      {
        role: 'security',
        skill: 'threat-model',
        title: 'Threat model STRIDE',
        inputs: ['Kiến trúc', 'Data flow'],
        after: ['architect:system-design'],
      },
    ],
  },
  {
    code: 'P3',
    name: 'Implement',
    gate: 'G4',
    steps: [
      {
        role: 'developer',
        skill: 'tdd-implement',
        title: 'Implement theo story (TDD, lát cắt dọc)',
        inputs: ['Story đã approve', 'Thiết kế'],
      },
      {
        role: 'reviewer',
        skill: 'code-review',
        title: 'Review PR, báo cáo coverage và chất lượng',
        inputs: ['PR'],
        after: ['developer:tdd-implement'],
      },
    ],
  },
  {
    code: 'P4',
    name: 'Kiểm thử',
    gate: 'G5',
    steps: [
      {
        role: 'tester',
        skill: 'test-automation',
        title: 'Test E2E và API tự động',
        inputs: ['Build staging', 'Acceptance criteria'],
      },
      {
        role: 'tester',
        skill: 'perf-test',
        title: 'Kiểm thử hiệu năng (k6)',
        inputs: ['Build staging', 'NFR'],
      },
    ],
  },
  {
    code: 'P5',
    name: 'Bảo mật & Vận hành',
    gate: 'G6',
    steps: [
      {
        role: 'security',
        skill: 'security-review',
        title: 'Rà soát bảo mật (SAST, SCA, secrets, DAST, container)',
        inputs: ['Repo', 'Image', 'Staging URL'],
      },
      {
        role: 'sre',
        skill: 'ops-readiness',
        title: 'Sẵn sàng vận hành (healthcheck, backup, alert, runbook)',
        inputs: ['Cấu hình Coolify'],
      },
    ],
  },
  {
    code: 'P6',
    name: 'Phát hành',
    gate: 'G7',
    steps: [
      {
        role: 'release',
        skill: 'release',
        title: 'Phát hành (tag, changelog, release note, smoke test)',
        inputs: ['Go từ G6'],
      },
    ],
  },
  {
    code: 'P7',
    name: 'Vận hành',
    gate: null,
    steps: [
      {
        role: 'sre',
        skill: 'ops-monitor',
        title: 'Theo dõi uptime và lỗi production',
        inputs: ['Production'],
      },
      {
        role: 'reporter',
        skill: 'ops-monitor',
        title: 'Báo cáo vận hành hằng ngày',
        inputs: ['Production'],
      },
    ],
  },
];

export interface GateChecklistItem {
  /** Khoá ổn định, dùng trong API và số liệu tự tick. */
  key: string;
  label: string;
  /** true = đo được, hệ thống tự tick (API-05); false = PM tick tay. */
  auto: boolean;
}

export interface GateChecklist {
  name: string;
  items: readonly GateChecklistItem[];
}

export const GATE_CHECKLISTS: Readonly<Record<GateCode, GateChecklist>> = {
  G1: {
    name: 'Yêu cầu',
    items: [
      { key: 'no_blocking_questions', label: 'Không còn câu hỏi blocking', auto: true },
      { key: 'scope_clear', label: 'Phạm vi in/out rõ ràng', auto: false },
      { key: 'nfr_defined', label: 'Có NFR (hiệu năng, bảo mật, khả dụng)', auto: false },
      { key: 'acceptance_criteria', label: 'Có tiêu chí nghiệm thu ở mức tổng quát', auto: false },
    ],
  },
  G2: {
    name: 'Tài liệu',
    items: [
      {
        key: 'stories_gherkin',
        label: 'Mỗi story có acceptance criteria dạng Given/When/Then',
        auto: false,
      },
      { key: 'estimates_milestones', label: 'Có ước lượng và milestone', auto: false },
      { key: 'risk_register', label: 'Có risk register với owner', auto: false },
      { key: 'prd_confirmed', label: 'PRD đã được khách xác nhận (nếu cần)', auto: false },
    ],
  },
  G3: {
    name: 'Thiết kế',
    items: [
      { key: 'design_consistent', label: 'C4 + ERD + OpenAPI nhất quán với nhau', auto: false },
      { key: 'mock_covers_stories', label: 'Mock UI phủ toàn bộ story', auto: false },
      { key: 'adr_written', label: 'ADR cho các quyết định lớn', auto: false },
      {
        key: 'threat_model_mitigated',
        label: 'Threat model không còn rủi ro High chưa có biện pháp',
        auto: false,
      },
    ],
  },
  G4: {
    name: 'Code',
    items: [
      { key: 'ci_green', label: 'CI xanh', auto: true },
      { key: 'coverage_80', label: 'Coverage ≥ 80% ở code mới', auto: true },
      {
        key: 'no_review_blockers',
        label: 'Reviewer agent không còn comment mức blocker',
        auto: true,
      },
      { key: 'preview_running', label: 'Preview deployment chạy được', auto: true },
    ],
  },
  G5: {
    name: 'Chất lượng',
    items: [
      { key: 'e2e_pass', label: 'E2E pass 100% luồng chính', auto: true },
      { key: 'no_critical_high_bugs', label: 'Không còn bug Critical/High', auto: true },
      { key: 'k6_meets_nfr', label: 'Kết quả k6 đạt NFR', auto: false },
    ],
  },
  G6: {
    name: 'Go/No-Go',
    items: [
      {
        key: 'no_critical_high_vulns',
        label: '0 lỗ hổng Critical/High chưa xử lý (hoặc có exception được ký)',
        auto: true,
      },
      { key: 'backup_restore_tested', label: 'Backup + restore đã thử', auto: false },
      { key: 'alerts_working', label: 'Alert hoạt động', auto: false },
      { key: 'runbook_rollback', label: 'Có runbook và rollback plan', auto: false },
    ],
  },
  G7: {
    name: 'Live',
    items: [
      { key: 'smoke_pass', label: 'Smoke test production pass', auto: true },
      { key: 'stable_24h', label: 'Error rate và uptime ổn định 24h', auto: false },
      { key: 'docs_handed_over', label: 'Bàn giao tài liệu', auto: false },
    ],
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
