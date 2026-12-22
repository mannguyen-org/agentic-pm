import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { PM, mockApi } from './mock-api';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(PM.email);
  await page.getByLabel('Mật khẩu').fill(PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(PM.totp);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Server SSE thật (log realtime đi qua mạng của trình duyệt, không đệm). */
async function sseServer() {
  const clients: ServerResponse[] = [];
  const opened: string[] = [];
  const server = createServer((req, res) => {
    opened.push(req.url ?? '');
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'access-control-allow-origin': 'http://localhost:3100',
      'access-control-allow-credentials': 'true',
    });
    res.flushHeaders();
    clients.push(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const send = (seq: number, text: string, kind = 'text') => {
    const data = JSON.stringify({ seq, at: new Date().toISOString(), kind, text });
    for (const c of clients) c.write(`id: ${seq}\ndata: ${data}\n\n`);
  };
  return {
    port,
    opened,
    send,
    /** Cắt mọi kết nối (mô phỏng mạng rớt). */
    drop: () => clients.splice(0).forEach((c) => c.destroy()),
    end: (exitStatus: string) => {
      for (const c of clients.splice(0))
        c.end(`event: end\ndata: {"exitStatus":"${exitStatus}"}\n\n`);
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const logBox = (page: Page) => page.getByRole('log', { name: 'Dòng log' });

test('DoD: log realtime hiện trong < 2 giây; mất mạng thì nối lại, không lặp dòng', async ({
  page,
}) => {
  const api = await mockApi(page);
  const sse = await sseServer();
  api.runs.streamPort = sse.port;
  try {
    await login(page);
    await page.goto('/runs');
    await expect(page.getByRole('heading', { name: 'Agent Runs' })).toBeVisible();
    await page.getByRole('button', { name: /^US-05 Pipeline deal/ }).click();
    await expect(page).toHaveURL(/\?run=r-live/);
    await expect.poll(() => sse.opened.length).toBe(1);
    await expect(page.getByRole('status').filter({ hasText: 'realtime' })).toBeVisible();

    const t0 = Date.now();
    sse.send(0, 'git clone acme/crm → branch agent/US-05');
    await expect(logBox(page)).toContainText('git clone acme/crm');
    expect(Date.now() - t0).toBeLessThan(2000);

    sse.send(1, 'viết test: 6 failed (đúng kỳ vọng)', 'error');
    await expect(logBox(page)).toContainText('6 failed');

    // Mạng rớt: client nối lại với after=1, server phát lại dòng 1 thì client bỏ qua.
    sse.drop();
    await expect.poll(() => sse.opened.length, { timeout: 5000 }).toBe(2);
    expect(sse.opened[1]).toContain('after=1');
    sse.send(1, 'viết test: 6 failed (đúng kỳ vọng)', 'error');
    const t1 = Date.now();
    sse.send(2, 'implement deals.service.ts → 6 passed', 'result');
    await expect(logBox(page)).toContainText('6 passed');
    expect(Date.now() - t1).toBeLessThan(2000);
    await expect(logBox(page).getByText('6 failed')).toHaveCount(1);

    sse.end('success');
    await expect(page.getByRole('status').filter({ hasText: 'run đã kết thúc' })).toBeVisible();
  } finally {
    await sse.close();
  }
});

test('Lọc theo dự án và trạng thái; link giữ bộ lọc', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto('/runs');
  await expect(page.getByText('4 run · 1 đang chạy · 1 lỗi')).toBeVisible();
  await page.getByRole('combobox', { name: 'Trạng thái' }).selectOption('error');
  await expect(page).toHaveURL(/status=error/);
  await expect(page.getByText('1 run · 0 đang chạy · 1 lỗi')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Mock UI 12 màn/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Trạng thái' }).selectOption('');
  await page.getByRole('combobox', { name: 'Dự án' }).selectOption({ label: 'CRM-ACME' });
  await expect(page).toHaveURL(/project=p1/);
  await expect(page.getByText('3 run · 1 đang chạy · 0 lỗi')).toBeVisible();
});

test('Huỷ run có hỏi lại; Chạy lại task failed và blocked', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/runs');
  await page
    .getByRole('button', { name: 'Huỷ run US-05 Pipeline deal' })

    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Huỷ run “US-05 Pipeline deal”?');
  await dialog.getByRole('button', { name: 'Huỷ run' }).click();
  await expect(page.getByText('Đã gửi lệnh huỷ')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Huỷ run US-05 Pipeline deal' })).toHaveText(
    'Đang huỷ',
  );

  await page
    .getByRole('button', { name: 'Chạy lại Mock UI 12 màn' })

    .click();
  await expect(page.getByText('Đã đưa task vào hàng đợi chạy lại.')).toBeVisible();
  await page
    .getByRole('button', { name: 'Chạy lại Rà soát bảo mật' })

    .click();
  await expect
    .poll(() => api.runs.calls)
    .toEqual(['cancel:r-live', 'retry:task-r-timeout', 'unblock:task-r-cancel']);
  // Run xong và chờ duyệt: không có nút Chạy lại.
  await expect(page.getByRole('button', { name: 'Chạy lại Phân tích yêu cầu' })).toHaveCount(0);
});
