import type { Page, Route } from '@playwright/test';
import { MOCK_API } from '../playwright.config';

export const PM = { email: 'pm@example.test', password: 'correct-horse', totp: '123456' };

/** Số liệu Dashboard giả (cùng hình dạng GET /dashboard). */
export const DASHBOARD = {
  generatedAt: '2027-01-10T07:00:00.000Z',
  date: '2027-01-10',
  timeZone: 'Asia/Ho_Chi_Minh',
  kpis: {
    activeProjects: 3,
    waitingOnCustomer: 1,
    pending: { total: 4, tasks: 3, gates: 1 },
    runsToday: { total: 23, succeeded: 19, failed: 2, running: 2, cancelled: 0 },
    cost: { today: 12.4, month: 186 },
  },
  projects: [
    {
      id: 'p1',
      code: 'CRM-ACME',
      name: 'CRM',
      customer: 'Khách ACME',
      status: 'active',
      currentPhase: 'P3',
      progress: 58,
      pendingTasks: 3,
      pendingGates: 0,
      openBlockingQuestions: 0,
    },
    {
      id: 'p2',
      code: 'LANDING-KOI',
      name: 'Landing',
      customer: 'Koi Tea',
      status: 'active',
      currentPhase: 'P0',
      progress: 8,
      pendingTasks: 0,
      pendingGates: 0,
      openBlockingQuestions: 2,
    },
  ],
  inbox: {
    tasks: [
      {
        id: 't1',
        title: '#42 Quản lý lead',
        projectId: 'p1',
        projectCode: 'CRM-ACME',
        phase: 'P3',
        agentRole: 'developer',
        skill: 'implement',
        priority: 'high',
        attempt: 1,
        waitingSince: '2027-01-10T04:00:00.000Z',
      },
    ],
    gates: [{ id: 'g1', code: 'G3', projectId: 'p3', projectCode: 'BOOKING-SPA', phase: 'P2' }],
  },
  schedule: [
    {
      time: '08:00',
      job: 'daily-run',
      label: 'daily-run',
      state: 'done',
      runs: 18,
      execution: { status: 'success', startedAt: '2027-01-10T01:00:00.000Z', trigger: 'cron' },
    },
    {
      time: '13:00',
      job: 'rework-run',
      label: 'rework-run',
      state: 'running',
      runs: 3,
      execution: null,
    },
    {
      time: '18:00',
      job: 'daily-report',
      label: 'Báo cáo Telegram',
      state: 'upcoming',
      runs: null,
    },
    {
      time: '02:00',
      job: 'nightly-scan',
      label: 'nightly-scan + backup',
      nextDay: true,
      state: 'upcoming',
      runs: null,
    },
  ],
};

/** Dự án CRM-ACME (p1) cho UI-04: P0 xong, P1 đang chạy, G2 có một mục tick tay. */
export function projectFixture() {
  const gate = (code: string, name: string, status: string) => ({
    id: `g-${code}`,
    code,
    name,
    status,
    checklist: [
      { key: 'docs', item: 'Đủ tài liệu khởi động', checked: true, auto: true },
      { key: 'pm-read', item: 'PM đã đọc PRD', checked: false, auto: false },
    ],
    decidedAt: null,
  });
  const codes = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
  const gates = [
    'Yêu cầu',
    'Khởi động',
    'Thiết kế',
    'Implement',
    'Kiểm thử',
    'Bảo mật',
    'Phát hành',
  ];
  const task = (id: string, phase: string, title: string, status: string, extra = {}) => ({
    id,
    projectId: 'p1',
    phase,
    title,
    description: '',
    agentRole: phase === 'P0' ? 'analyst' : 'ba',
    skill: 'x',
    status,
    priority: 'medium',
    inputRefs: [],
    dueDate: null,
    attempt: 1,
    lastFailure: null,
    dependsOn: [],
    allowedEvents: [],
    createdAt: '2027-01-08T01:00:00.000Z',
    updatedAt: '2027-01-08T01:00:00.000Z',
    ...extra,
  });
  return {
    project: {
      id: 'p1',
      code: 'CRM-ACME',
      name: 'Hệ thống CRM cho ACME',
      status: 'active',
      currentPhase: 'P1',
      customer: { id: 'c1', name: 'Khách ACME' },
      openBlockingQuestions: 1,
      createdAt: '2027-01-02T01:00:00.000Z',
      tokenBudget: 8_000_000,
      techStack: {},
      repoUrl: 'https://github.com/acme/crm',
      updatedAt: '2027-01-08T01:00:00.000Z',
      phases: codes.map((code, i) => ({
        id: `ph-${code}`,
        code,
        status: i === 0 ? 'approved' : i === 1 ? 'active' : 'pending',
        startedAt: null,
        approvedAt: null,
        gate:
          i < 7 ? { ...gate(`G${i + 1}`, gates[i] ?? '', i === 0 ? 'approved' : 'open') } : null,
      })),
    },
    tasks: [
      task('t0', 'P0', 'Phân tích yêu cầu', 'approved'),
      task('t1', 'P1', 'Viết PRD', 'running'),
      task('t2', 'P1', 'Kế hoạch dự án', 'failed', { lastFailure: 'timeout', priority: 'high' }),
      task('t3', 'P1', 'User story', 'draft'),
    ],
    files: [
      {
        id: 'rf-a',
        projectId: 'p1',
        filename: 'mo-ta-du-an.md',
        contentType: 'text/markdown',
        size: 540,
        sha256: null,
        status: 'uploaded',
        createdAt: '2027-01-02T01:00:00.000Z',
        uploadedAt: '2027-01-02T01:00:00.000Z',
      },
    ],
    questions: [
      {
        id: 'q1',
        projectId: 'p1',
        text: 'Có cần đăng nhập bằng Google không?',
        blocking: true,
        status: 'open',
        answer: null as string | null,
        answeredAt: null,
        createdAt: '2027-01-03T01:00:00.000Z',
      },
    ],
    artifacts: [
      {
        id: 'a1',
        path: 'docs/00-intake/analysis.md',
        type: 'doc',
        version: 2,
        versions: 2,
        approved: true,
        createdAt: '2027-01-03T01:00:00.000Z',
        phase: 'P0',
        taskId: 't0',
        taskTitle: 'Phân tích yêu cầu',
      },
      {
        id: 'a2',
        path: 'docs/01-kickoff/prd.md',
        type: 'doc',
        version: 1,
        versions: 1,
        approved: false,
        createdAt: '2027-01-08T01:00:00.000Z',
        phase: 'P1',
        taskId: 't1',
        taskTitle: 'Viết PRD',
      },
    ],
  };
}

/** UI-05: hai task chờ duyệt (t1 PR có diff, t2 tài liệu) và một gate. */
export function reviewFixture() {
  const task = (id: string, title: string, agentRole: string, skill: string) => ({
    id,
    title,
    description: '',
    status: 'awaiting_review',
    agentRole,
    skill,
    priority: 'high',
    attempt: 1,
    phase: 'P1',
    updatedAt: '2027-01-10T04:00:00.000Z',
  });
  const run = (id: string, prUrl: string | null) => ({
    id,
    model: 'opus',
    summary: 'Đã viết PRD và 12 user story theo Gherkin.',
    tokensIn: 182_000,
    tokensOut: 46_000,
    costUsd: 3.1,
    prUrl,
    skillVersion: 'kickoff-docs@1.2.0',
    startedAt: '2027-01-10T03:00:00.000Z',
    endedAt: '2027-01-10T03:31:00.000Z',
  });
  const gate = {
    id: 'g2',
    code: 'G2',
    name: 'Duyệt yêu cầu',
    projectId: 'p1',
    phase: 'P1',
    phaseStatus: 'active',
    status: 'open',
    checklist: [
      { key: 'stories', item: 'Story đủ Gherkin', checked: true, auto: true },
      { key: 'scope', item: 'PM đồng ý phạm vi', checked: false, auto: false },
    ],
    metrics: {},
    decidedAt: null,
    readiness: { ready: false, blockers: ['scope'] },
  };
  const project = { id: 'p1', code: 'CRM-ACME', name: 'Hệ thống CRM cho ACME', status: 'active' };
  return {
    views: {
      t1: {
        task: task('t1', 'Viết PRD', 'ba', 'kickoff-docs'),
        project,
        run: run('r1', 'https://github.com/acme/crm/pull/7'),
        artifacts: [
          { id: 'a1', path: 'docs/prd.md', type: 'prd', version: 2, approved: false },
          { id: 'a2', path: 'docs/flow.mmd', type: 'diagram', version: 1, approved: false },
        ],
        gate,
        reviews: [] as unknown[],
      },
      t2: {
        task: task('t2', 'Thiết kế kiến trúc', 'architect', 'architecture'),
        project,
        run: run('r2', null),
        artifacts: [
          { id: 'a3', path: 'docs/adr-001.md', type: 'adr', version: 1, approved: false },
        ],
        gate,
        reviews: [] as unknown[],
      },
    } as Record<
      string,
      { task: { id: string; title: string; status: string } } & Record<string, unknown>
    >,
    contents: {
      a1: '# PRD\n\nMục tiêu: quản lý lead.\n\n- Tạo lead\n- Gán người phụ trách\n',
      a2: 'flowchart LR\n  A[Lead] --> B[Khách hàng]\n',
      a3: '# ADR-001\n\nChọn PostgreSQL.\n',
    } as Record<string, string>,
    diff: {
      prUrl: 'https://github.com/acme/crm/pull/7',
      truncated: false,
      files: [
        {
          path: 'docs/prd.md',
          status: 'modified',
          additions: 1,
          deletions: 1,
          patch: '@@ -1,3 +1,3 @@\n # PRD\n-Mục tiêu: cũ\n+Mục tiêu: quản lý lead.\n',
        },
      ],
    },
    /** Lần quyết định kế tiếp trả 409 (task đã đổi trạng thái). */
    conflictOnce: false,
    decisions: [] as { id: string; kind: string; body: Record<string, unknown> }[],
  };
}

/** Danh sách dự án (trang /projects). */
export function projectListFixture() {
  const base = {
    status: 'active',
    openBlockingQuestions: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    pendingGates: 0,
    pendingReviews: 0,
  };
  return [
    {
      ...base,
      id: 'p1',
      code: 'CRM-ACME',
      name: 'Hệ thống CRM cho ACME',
      currentPhase: 'P3',
      customer: { id: 'c1', name: 'ACME' },
      progress: 58,
      pendingReviews: 2,
      costUsd: 64.2,
    },
    {
      ...base,
      id: 'p2',
      code: 'BOOKING-SPA',
      name: 'Đặt lịch Lotus Spa',
      currentPhase: 'P2',
      customer: { id: 'c2', name: 'Lotus Spa' },
      progress: 35,
      pendingGates: 1,
      costUsd: 41,
    },
    {
      ...base,
      id: 'p3',
      code: 'HRM-NOIBO',
      name: 'HRM nội bộ',
      currentPhase: 'P5',
      customer: null,
      progress: 82,
      costUsd: 97,
    },
    {
      ...base,
      id: 'p4',
      code: 'LANDING-KOI',
      name: 'Landing page Koi Tea',
      currentPhase: 'P0',
      customer: { id: 'c3', name: 'Koi Tea' },
      progress: 8,
      openBlockingQuestions: 3,
      costUsd: 3,
    },
    {
      ...base,
      id: 'p5',
      code: 'SHOP-MINH',
      name: 'Shop online',
      status: 'done',
      currentPhase: 'P7',
      customer: { id: 'c4', name: 'Minh Store' },
      progress: 100,
      costUsd: 118,
    },
  ];
}

/** UI-06: bốn run (đang chạy, timeout có thể chạy lại, xong, đã huỷ). */
export function runsFixture() {
  const item = (
    id: string,
    status: string,
    title: string,
    taskStatus: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    status,
    exitStatus: status === 'running' ? null : status,
    startedAt: '2027-01-05T08:00:00.000Z',
    endedAt: status === 'running' ? null : '2027-01-05T08:23:00.000Z',
    cancelRequested: false,
    model: 'opus',
    agentRole: 'developer',
    skillVersion: 'tdd-implement@2.1.0',
    tokensIn: 32_000,
    tokensOut: 9_000,
    costUsd: 0.62,
    prUrl: null,
    task: { id: `task-${id}`, title, status: taskStatus, attempt: 1 },
    project: { id: 'p1', code: 'CRM-ACME' },
    ...extra,
  });
  return {
    items: [
      item('r-live', 'running', 'US-05 Pipeline deal', 'running'),
      item('r-timeout', 'timeout', 'Mock UI 12 màn', 'failed', {
        project: { id: 'p2', code: 'BOOKING-SPA' },
      }),
      item('r-ok', 'success', 'Phân tích yêu cầu', 'awaiting_review'),
      item('r-cancel', 'cancelled', 'Rà soát bảo mật', 'blocked'),
    ],
    calls: [] as string[],
    /** Port của server SSE thật trong test (để đo độ trễ); 0 = trả log tĩnh. */
    streamPort: 0,
  };
}

/** API giả tối thiểu cho luồng đăng nhập; `signedIn` mô phỏng cookie refresh httpOnly. */
export async function mockApi(page: Page) {
  const state = {
    signedIn: false,
    loginCalls: 0,
    refreshCalls: 0,
    dashboardCalls: 0,
    dispatchCalls: 0,
    dispatchStatus: 200,
    /** UI-03: thứ tự gọi của Wizard, vd. `create:BOOKING-SPA`, `put:mo-ta-du-an.md`, `start`. */
    wizardCalls: [] as string[],
    takenCodes: new Set<string>(['CRM-ACME']),
    /** Tên file mà lần PUT kế tiếp lên lưu trữ sẽ lỗi (một lần). */
    failPutOnce: new Set<string>(),
    lastCreate: null as Record<string, unknown> | null,
    uploads: {} as Record<string, string>,
    /** UI-04: dữ liệu dự án p1 (test sửa trực tiếp để mô phỏng thay đổi từ server). */
    detail: projectFixture(),
    detailCalls: [] as string[],
    review: reviewFixture(),
    projectList: projectListFixture(),
    runs: runsFixture(),
  };
  const fileNames = new Map<string, string>();

  async function reply(route: Route, status: number, body?: unknown) {
    const cors = {
      'access-control-allow-origin': 'http://localhost:3100',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS',
    };
    await route.fulfill({
      status,
      headers: body === undefined ? cors : { ...cors, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  await page.route(`${MOCK_API}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return reply(route, 204);

    if (path === '/auth/login') {
      state.loginCalls += 1;
      const b = req.postDataJSON() as Record<string, string>;
      if (b.email === PM.email && b.password === PM.password && b.totp === PM.totp) {
        state.signedIn = true;
        return reply(route, 200, { accessToken: `tok-${state.loginCalls}`, expiresIn: 900 });
      }
      return reply(route, 401, { message: 'Unauthorized' });
    }
    if (path === '/auth/refresh') {
      state.refreshCalls += 1;
      return state.signedIn
        ? reply(route, 200, { accessToken: `tok-r${state.refreshCalls}`, expiresIn: 900 })
        : reply(route, 401, { message: 'Unauthorized' });
    }
    if (path === '/auth/logout') {
      state.signedIn = false;
      return reply(route, 204);
    }
    if (path === '/auth/me') {
      const auth = req.headers()['authorization'] ?? '';
      return state.signedIn && auth.startsWith('Bearer tok-')
        ? reply(route, 200, { kind: 'pm', id: 'pm-1', role: 'pm', name: 'Mẫn' })
        : reply(route, 401, { message: 'Unauthorized' });
    }
    const authed =
      state.signedIn && (req.headers()['authorization'] ?? '').startsWith('Bearer tok-');
    if (path === '/dashboard') {
      state.dashboardCalls += 1;
      return authed ? reply(route, 200, DASHBOARD) : reply(route, 401, { message: 'Unauthorized' });
    }
    if (path === '/jobs/daily-run/run' && req.method() === 'POST') {
      state.dispatchCalls += 1;
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const ok = state.dispatchStatus === 200;
      return reply(route, 200, {
        id: `exec-${state.dispatchCalls}`,
        job: 'daily-run',
        trigger: 'manual',
        triggeredBy: 'pm:Mẫn',
        status: ok ? 'success' : 'failed',
        startedAt: '2027-01-10T03:00:00.000Z',
        endedAt: '2027-01-10T03:00:01.000Z',
        result: ok ? { dispatched: ['t7', 't8'] } : null,
        error: ok ? null : 'Chưa cấu hình hàng đợi (REDIS_URL)',
      });
    }
    if (path === '/projects' && req.method() === 'GET') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      return reply(route, 200, state.projectList);
    }
    if (path === '/projects' && req.method() === 'POST') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const b = req.postDataJSON() as Record<string, unknown>;
      const code = String(b['code']);
      state.wizardCalls.push(`create:${code}`);
      if (state.takenCodes.has(code)) {
        return reply(route, 409, { message: `Mã dự án ${code} đã tồn tại` });
      }
      state.takenCodes.add(code);
      state.lastCreate = b;
      return reply(route, 201, {
        id: 'np1',
        code,
        name: b['name'],
        status: 'active',
        currentPhase: 'P0',
        repoBootstrap: {
          status: 'created',
          warnings: ['Gói Free: chưa đặt được branch protection'],
          error: null,
        },
      });
    }
    let m = /^\/projects\/([^/]+)\/requirements$/.exec(path);
    if (m && req.method() === 'POST') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const b = req.postDataJSON() as { filename: string; contentType: string };
      const fid = `rf${fileNames.size + 1}`;
      fileNames.set(fid, b.filename);
      state.wizardCalls.push(`presign:${b.filename}`);
      return reply(route, 201, {
        file: { id: fid, filename: b.filename, status: 'pending' },
        upload: {
          url: `${MOCK_API}/s3/${fid}`,
          method: 'PUT',
          headers: { 'Content-Type': b.contentType },
          expiresAt: '2027-01-10T08:00:00.000Z',
        },
      });
    }
    m = /^\/s3\/([^/]+)$/.exec(path);
    if (m && req.method() === 'PUT') {
      const name = fileNames.get(m[1] ?? '') ?? '?';
      if (state.failPutOnce.delete(name)) {
        state.wizardCalls.push(`put-failed:${name}`);
        return reply(route, 500);
      }
      state.wizardCalls.push(`put:${name}`);
      state.uploads[name] = req.postData() ?? '';
      return reply(route, 200);
    }
    m = /^\/projects\/([^/]+)\/requirements\/([^/]+)\/complete$/.exec(path);
    if (m && req.method() === 'POST') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const done = fileNames.get(m[2] ?? '') ?? '?';
      state.wizardCalls.push(`complete:${done}`);
      if (m[1] === 'p1') {
        state.detail.files.push({
          ...state.detail.files[0]!,
          id: m[2] ?? 'rf',
          filename: done,
          size: (state.uploads[done] ?? '').length,
        });
      }
      return reply(route, 200, { id: m[2], status: 'uploaded' });
    }
    m = /^\/projects\/(p1)(\/[a-z]+)?$/.exec(path);
    if (m && req.method() === 'GET') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const d = state.detail;
      const sub = m[2] ?? '';
      if (sub === '') return reply(route, 200, d.project);
      if (sub === '/tasks') return reply(route, 200, d.tasks);
      if (sub === '/requirements') return reply(route, 200, d.files);
      if (sub === '/questions') return reply(route, 200, d.questions);
      if (sub === '/artifacts') return reply(route, 200, d.artifacts);
      // QA-02: KPI pilot.
      if (sub === '/metrics')
        return reply(route, 200, {
          firstPass: { decided: 4, firstTime: 3, rate: 0.75, meetsTarget: true },
          reviewWait: {
            decided: 5,
            medianHours: 14.5,
            maxHours: 30,
            overTarget: 3,
            pending: 2,
            oldestPendingHours: 6,
            meetsTarget: false,
          },
          cost: {
            totalUsd: 6.2,
            runs: 7,
            failedRuns: 1,
            byPhase: [
              { phase: 'P0', usd: 1.4, runs: 2 },
              { phase: 'P1', usd: 4.8, runs: 5 },
            ],
          },
        });
    }
    if (path === '/projects/p1' && req.method() === 'PATCH') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const b = req.postDataJSON() as { status: string };
      state.detailCalls.push(`status:${b.status}`);
      state.detail.project.status = b.status;
      return reply(route, 200, state.detail.project);
    }
    m = /^\/gates\/([^/]+)\/(checklist|approve|request-changes)$/.exec(path);
    if (m && authed && m[1] !== 'g2') {
      const phase = state.detail.project.phases.find((p) => p.gate?.id === m?.[1]);
      const gate = phase?.gate;
      if (!phase || !gate) return reply(route, 404, { message: 'no gate' });
      if (m[2] === 'checklist' && req.method() === 'PATCH') {
        const b = req.postDataJSON() as { key: string; checked: boolean };
        state.detailCalls.push(`tick:${b.key}:${b.checked}`);
        gate.checklist = gate.checklist.map((i) =>
          i.key === b.key ? { ...i, checked: b.checked } : i,
        );
        return reply(route, 200, gate);
      }
      if (m[2] === 'request-changes' && req.method() === 'POST') {
        const b = req.postDataJSON() as { taskIds: string[]; feedback: string };
        state.detailCalls.push(`rework:${gate.code}:${b.taskIds.join(',')}:${b.feedback}`);
        phase.status = 'active';
        for (const id of b.taskIds) {
          const src = state.detail.tasks.find((t) => t.id === id);
          if (src) {
            state.detail.tasks.push({
              ...src,
              id: `${id}-r`,
              title: `[${gate.code}] Làm lại: ${src.title}`,
              status: 'draft',
            });
          }
        }
        return reply(route, 200, gate);
      }
      if (m[2] === 'approve' && req.method() === 'POST') {
        state.detailCalls.push(`approve:${gate.code}`);
        gate.status = 'approved';
        phase.status = 'approved';
        const next = state.detail.project.phases[state.detail.project.phases.indexOf(phase) + 1];
        if (next) {
          next.status = 'active';
          state.detail.project.currentPhase = next.code;
        }
        return reply(route, 200, gate);
      }
    }
    m = /^\/projects\/p1\/questions\/([^/]+)\/(send|answer)$/.exec(path);
    if (m && req.method() === 'POST' && authed) {
      const q = state.detail.questions.find((x) => x.id === m?.[1]);
      if (!q) return reply(route, 404, { message: 'no question' });
      state.detailCalls.push(`${m[2]}:${q.id}`);
      if (m[2] === 'send') q.status = 'sent';
      else {
        q.status = 'answered';
        q.answer = (req.postDataJSON() as { answer: string }).answer;
      }
      return reply(route, 200, q);
    }
    m = /^\/projects\/([^/]+)\/start$/.exec(path);
    if (m && req.method() === 'POST') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      state.wizardCalls.push('start');
      return reply(route, 200, { projectId: m[1], phase: 'P0', queued: ['t-p0'], waiting: [] });
    }
    if (path === '/reviews' && req.method() === 'GET') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const tasks = Object.values(state.review.views)
        .filter((v) => v.task.status === 'awaiting_review')
        .map((v) => ({
          id: v.task.id,
          title: v.task.title,
          projectId: 'p1',
          projectCode: 'CRM-ACME',
          phase: 'P1',
          agentRole: (v.task as { agentRole?: string }).agentRole ?? 'ba',
          skill: 'kickoff-docs',
          priority: 'high',
          attempt: 1,
          waitingSince: '2027-01-10T04:00:00.000Z',
        }));
      return reply(route, 200, {
        tasks,
        gates: [{ id: 'g9', code: 'G3', projectId: 'p1', projectCode: 'CRM-ACME', phase: 'P2' }],
      });
    }
    m = /^\/tasks\/([^/]+)\/(review|diff|approve|request-changes|reject)$/.exec(path);
    if (m && authed) {
      const v = state.review.views[m[1] ?? ''];
      if (!v) return reply(route, 404, { message: 'Task not found' });
      if (m[2] === 'review') return reply(route, 200, v);
      if (m[2] === 'diff') {
        return reply(
          route,
          200,
          v.task.id === 't1' ? state.review.diff : { prUrl: null, files: [], truncated: false },
        );
      }
      if (req.method() === 'POST') {
        if (state.review.conflictOnce) {
          state.review.conflictOnce = false;
          v.task.status = 'changes_requested';
          return reply(route, 409, { message: 'Task is not awaiting review' });
        }
        const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        state.review.decisions.push({ id: v.task.id, kind: m[2] ?? '', body });
        v.task.status =
          m[2] === 'approve' ? 'done' : m[2] === 'reject' ? 'rejected' : 'changes_requested';
        return reply(route, 200, v.task);
      }
    }
    m = /^\/artifacts\/([^/]+)\/content$/.exec(path);
    if (m && authed) {
      const text = state.review.contents[m[1] ?? ''];
      const path2 = Object.values(state.review.views)
        .flatMap((v) => v.artifacts as { id: string; path: string; type: string }[])
        .find((a) => a.id === m?.[1]);
      if (text === undefined || !path2) return reply(route, 404, { message: 'not found' });
      return reply(route, 200, {
        id: path2.id,
        path: path2.path,
        type: path2.type,
        version: 1,
        size: text.length,
        content: text,
        unavailable: null,
      });
    }
    m = /^\/gates\/(g2)\/checklist$/.exec(path);
    if (m && authed && req.method() === 'PATCH') {
      const b = req.postDataJSON() as { key: string; checked: boolean };
      const g = state.review.views.t1?.gate as { checklist: { key: string; checked: boolean }[] };
      g.checklist = g.checklist.map((i) => (i.key === b.key ? { ...i, checked: b.checked } : i));
      state.review.decisions.push({ id: 'g2', kind: `tick:${b.key}:${b.checked}`, body: {} });
      return reply(route, 200, g);
    }
    if (path === '/runs' && req.method() === 'GET') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      const q = new URL(req.url()).searchParams;
      const err = ['failed', 'timeout', 'budget_exceeded'];
      const runs = state.runs.items.filter(
        (r) =>
          (!q.get('projectId') || r.project.id === q.get('projectId')) &&
          (!q.get('status') ||
            (q.get('status') === 'error' ? err.includes(r.status) : r.status === q.get('status'))),
      );
      return reply(route, 200, { runs, next: null });
    }
    m = /^\/runs\/([^/]+)\/(stream|events|cancel)$/.exec(path);
    if (m && authed) {
      const run = state.runs.items.find((r) => r.id === m?.[1]);
      if (!run) return reply(route, 404, { message: 'Run not found' });
      if (m[2] === 'stream' && state.runs.streamPort) {
        return route.continue({
          url: `http://localhost:${state.runs.streamPort}${path}${new URL(req.url()).search}`,
        });
      }
      if (m[2] === 'stream') {
        const body =
          `id: 0\ndata: ${JSON.stringify({ seq: 0, at: '2027-01-05T08:00:04.000Z', kind: 'init', text: 'job nhận bởi runner-1' })}\n\n` +
          `event: end\ndata: ${JSON.stringify({ exitStatus: run.exitStatus ?? 'success' })}\n\n`;
        return route.fulfill({
          status: 200,
          headers: {
            'content-type': 'text/event-stream',
            'access-control-allow-origin': 'http://localhost:3100',
            'access-control-allow-credentials': 'true',
          },
          body,
        });
      }
      if (m[2] === 'cancel' && req.method() === 'POST') {
        state.runs.calls.push(`cancel:${run.id}`);
        run.cancelRequested = true;
        return reply(route, 202, run);
      }
    }
    m = /^\/tasks\/([^/]+)\/transitions$/.exec(path);
    if (m && authed && req.method() === 'POST') {
      const run = state.runs.items.find((r) => r.task.id === m?.[1]);
      if (!run) return reply(route, 404, { message: 'no task' });
      const b = req.postDataJSON() as { event: string };
      state.runs.calls.push(`${b.event}:${run.task.id}`);
      run.task.status = 'queued';
      return reply(route, 200, { id: run.task.id, status: 'queued' });
    }
    return reply(route, 404, { message: 'not mocked' });
  });
  return state;
}
