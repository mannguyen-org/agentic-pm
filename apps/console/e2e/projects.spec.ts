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

const cards = (page: Page) =>
  page.getByRole('list', { name: 'Danh sách dự án' }).getByRole('listitem');

test('Danh sách dự án: không còn trang giữ chỗ; lọc, tìm, mở dự án', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto('/projects');
  await expect(page.getByText('chưa có trong bản này')).toHaveCount(0);
  await expect(page.getByText('4 đang chạy · 1 đã xong · chi phí agent $323')).toBeVisible();
  await expect(cards(page)).toHaveCount(4);

  const crm = cards(page).filter({ hasText: 'CRM-ACME' });
  await expect(crm).toContainText('chờ duyệt');
  await expect(crm).toContainText('2 task chờ duyệt');
  await expect(crm).toContainText('$64.2');
  await expect(crm.getByRole('progressbar', { name: 'Tiến độ CRM-ACME' })).toHaveAttribute(
    'aria-valuenow',
    '58',
  );
  await expect(cards(page).filter({ hasText: 'BOOKING-SPA' })).toContainText('G3 chờ anh duyệt');
  await expect(cards(page).filter({ hasText: 'LANDING-KOI' })).toContainText('đợi khách');

  const filters = page.getByRole('group', { name: 'Lọc dự án' });
  await filters.getByRole('button', { name: /^Chờ anh/ }).click();
  await expect(page).toHaveURL(/filter=waiting/);
  await expect(cards(page)).toHaveCount(2);
  await filters.getByRole('button', { name: /^Đã xong/ }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('SHOP-MINH');

  await filters.getByRole('button', { name: 'Tất cả' }).click();
  await page.getByRole('searchbox', { name: 'Tìm dự án' }).fill('lotus');
  await expect(cards(page)).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Tìm dự án' }).fill('xyz');
  await expect(page.getByText('Không có dự án khớp bộ lọc')).toBeVisible();

  await page.getByRole('searchbox', { name: 'Tìm dự án' }).fill('');
  await cards(page).filter({ hasText: 'CRM-ACME' }).getByRole('link').click();
  await expect(page).toHaveURL(/\/projects\/p1$/);
});

test('Nút Tạo dự án mở wizard', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto('/projects');
  await page.getByRole('link', { name: 'Tạo dự án' }).first().click();
  await expect(page).toHaveURL(/\/projects\/new$/);
});

test('API cũ hơn Console (thiếu tiến độ, chi phí): trang vẫn mở, hiện "–"', async ({ page }) => {
  const api = await mockApi(page);
  // Như lúc pm-api production chưa kịp deploy bản mới: chỉ trả các trường cũ.
  api.projectList = api.projectList.map(
    ({ progress: _p, costUsd: _c, pendingGates: _g, pendingReviews: _r, ...old }) => old,
  ) as typeof api.projectList;
  await login(page);
  await page.goto('/projects');
  await expect(page.getByText('Application error')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(4);
  await expect(page.getByText('4 đang chạy · 1 đã xong · chi phí agent –')).toBeVisible();
  const crm = cards(page).filter({ hasText: 'CRM-ACME' });
  await expect(crm).not.toContainText('undefined');
  await expect(crm).not.toContainText('NaN');
  await expect(crm.getByRole('progressbar', { name: 'Tiến độ CRM-ACME' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
});
