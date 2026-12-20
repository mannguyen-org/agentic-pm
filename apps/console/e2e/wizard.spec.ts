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

const next = (page: Page) => page.getByRole('button', { name: 'Tiếp tục →' }).click();

async function fillToConfirm(page: Page, code: string) {
  await page.getByRole('link', { name: 'Tạo dự án' }).click();
  await expect(page.getByRole('heading', { name: 'Bước 1/5 · Thông tin' })).toBeVisible();

  await next(page);
  await expect(page.getByText('Nhập tên dự án')).toBeVisible();

  await page.getByLabel('Mã dự án').fill(code);
  await page.getByLabel('Tên dự án').fill('Đặt lịch online cho spa');
  await page.getByLabel('Khách hàng (tuỳ chọn)').fill('Lotus Spa');
  await page.getByLabel('Email khách (tuỳ chọn)').fill('lienhe@lotus.test');
  await page.getByLabel('Hạn mong muốn (tuỳ chọn)').fill('2027-03-31');
  await page.getByLabel('Mô tả ngắn').fill('Khách đặt lịch, giữ chỗ, thanh toán online.');
  await next(page);

  await expect(page.getByRole('heading', { name: 'Bước 2/5 · Yêu cầu' })).toBeVisible();
  await page.getByLabel('Chọn file yêu cầu').setInputFiles([
    { name: 'brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 brief') },
    { name: 'virus.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') },
  ]);
  await expect(page.getByRole('alert').filter({ hasText: 'virus.exe' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'File đã chọn' }).getByText('brief.pdf'),
  ).toBeVisible();
  await next(page);

  await expect(page.getByRole('heading', { name: 'Bước 3/5 · Stack & Coolify' })).toBeVisible();
  await page.getByLabel('Staging').uncheck();
  await next(page);

  await expect(page.getByRole('heading', { name: 'Bước 4/5 · Agent & Budget' })).toBeVisible();
  await page.getByLabel('Ngân sách (triệu token)').fill('8');
  await expect(page.getByRole('listitem').filter({ hasText: 'Analyst' })).toBeVisible();
  await next(page);

  await expect(page.getByRole('heading', { name: 'Bước 5/5 · Xác nhận' })).toBeVisible();
  await expect(page.getByText('mo-ta-du-an.md, brief.pdf')).toBeVisible();
  await expect(page.getByText('8 triệu token')).toBeVisible();
}

test('Tạo dự án end-to-end: tạo (P0 draft) → tải file → start P0', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await fillToConfirm(page, 'BOOKING-SPA');

  await page.getByRole('button', { name: 'Tạo & chạy' }).click();
  await expect(page.getByRole('heading', { name: 'Đã tạo dự án BOOKING-SPA' })).toBeVisible();
  await expect(page.getByText('P0 · Intake đã vào hàng đợi (1 task)')).toBeVisible();
  await expect(page.getByText('Đã tạo repo GitHub')).toBeVisible();
  await expect(page.getByText('Gói Free: chưa đặt được branch protection')).toBeVisible();
  await expect(page.getByText('mo-ta-du-an.md, brief.pdf')).toBeVisible();

  expect(api.wizardCalls).toEqual([
    'create:BOOKING-SPA',
    'presign:mo-ta-du-an.md',
    'put:mo-ta-du-an.md',
    'complete:mo-ta-du-an.md',
    'presign:brief.pdf',
    'put:brief.pdf',
    'complete:brief.pdf',
    'start',
  ]);
  expect(api.lastCreate).toMatchObject({
    code: 'BOOKING-SPA',
    customer: { name: 'Lotus Spa', contactEmail: 'lienhe@lotus.test' },
    tokenBudget: 8_000_000,
    bootstrapRepo: true,
    startFirstPhase: false,
    techStack: { environments: ['preview', 'production'] },
  });
  expect(api.uploads['mo-ta-du-an.md']).toContain('31/03/2027');
  expect(api.uploads['mo-ta-du-an.md']).toContain('thanh toán online');

  await page.getByRole('link', { name: 'Về Dashboard' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('Mã trùng (409) quay về bước 1, sửa mã rồi tạo được', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await fillToConfirm(page, 'CRM-ACME');

  await page.getByRole('button', { name: 'Tạo & chạy' }).click();
  await expect(page.getByRole('heading', { name: 'Bước 1/5 · Thông tin' })).toBeVisible();
  await expect(page.getByText('Mã CRM-ACME đã có dự án khác dùng')).toBeVisible();
  expect(api.wizardCalls).toEqual(['create:CRM-ACME']);

  await page.getByLabel('Mã dự án').fill('CRM-ACME-2');
  for (let i = 0; i < 4; i += 1) await next(page);
  await page.getByRole('button', { name: 'Tạo & chạy' }).click();
  await expect(page.getByRole('heading', { name: 'Đã tạo dự án CRM-ACME-2' })).toBeVisible();
});

test('File lỗi: thử lại chỉ file đó, không tạo trùng dự án', async ({ page }) => {
  const api = await mockApi(page);
  api.failPutOnce.add('brief.pdf');
  await login(page);
  await fillToConfirm(page, 'BOOKING-SPA');

  await page.getByRole('button', { name: 'Tạo & chạy' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'một số file chưa tải được' }),
  ).toBeVisible();
  await expect(page.getByText(/Lỗi: Lưu trữ trả HTTP 500/)).toBeVisible();
  await expect(page.getByRole('button', { name: '← Quay lại' })).toHaveCount(0);
  expect(api.wizardCalls).not.toContain('start');

  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByRole('heading', { name: 'Đã tạo dự án BOOKING-SPA' })).toBeVisible();
  expect(api.wizardCalls.filter((c) => c.startsWith('create:'))).toHaveLength(1);
  expect(api.wizardCalls.slice(-4)).toEqual([
    'presign:brief.pdf',
    'put:brief.pdf',
    'complete:brief.pdf',
    'start',
  ]);
});
