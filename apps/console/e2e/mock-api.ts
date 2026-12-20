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
  };

  async function reply(route: Route, status: number, body?: unknown) {
    const cors = {
      'access-control-allow-origin': 'http://localhost:3100',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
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
    return reply(route, 404, { message: 'not mocked' });
  });
  return state;
}
