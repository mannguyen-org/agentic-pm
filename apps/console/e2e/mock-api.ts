import type { Page, Route } from '@playwright/test';
import { MOCK_API } from '../playwright.config';

export const PM = { email: 'pm@example.test', password: 'correct-horse', totp: '123456' };

/** API giả tối thiểu cho luồng đăng nhập; `signedIn` mô phỏng cookie refresh httpOnly. */
export async function mockApi(page: Page) {
  const state = { signedIn: false, loginCalls: 0, refreshCalls: 0 };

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
    return reply(route, 404, { message: 'not mocked' });
  });
  return state;
}
