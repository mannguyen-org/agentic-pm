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
    { time: '08:00', job: 'daily-run', label: 'daily-run', state: 'done', runs: 18 },
    { time: '13:00', job: 'rework-run', label: 'rework-run', state: 'running', runs: 3 },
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
  };
  const fileNames = new Map<string, string>();

  async function reply(route: Route, status: number, body?: unknown) {
    const cors = {
      'access-control-allow-origin': 'http://localhost:3100',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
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
    if (path === '/queue/dispatch' && req.method() === 'POST') {
      state.dispatchCalls += 1;
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      return state.dispatchStatus === 200
        ? reply(route, 200, { dispatched: ['t7', 't8'] })
        : reply(route, state.dispatchStatus, { message: 'Service Unavailable' });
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
      state.wizardCalls.push(`complete:${fileNames.get(m[2] ?? '') ?? '?'}`);
      return reply(route, 200, { id: m[2], status: 'uploaded' });
    }
    m = /^\/projects\/([^/]+)\/start$/.exec(path);
    if (m && req.method() === 'POST') {
      if (!authed) return reply(route, 401, { message: 'Unauthorized' });
      state.wizardCalls.push('start');
      return reply(route, 200, { projectId: m[1], phase: 'P0', queued: ['t-p0'], waiting: [] });
    }
    return reply(route, 404, { message: 'not mocked' });
  });
  return state;
}
