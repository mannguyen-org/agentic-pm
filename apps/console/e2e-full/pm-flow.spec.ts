import { expect, type Page, test } from '@playwright/test';
import { E2E_PM } from '../playwright.full.config';
import { totp } from './totp';

/**
 * QA-01: một vòng P0 của PM trên stack thật, không mock API.
 * Đăng nhập 2FA → wizard tạo dự án + tải file yêu cầu lên Garage → runner giả chạy task P0 →
 * duyệt task trong Inbox → duyệt Gate G1 → dự án sang P1 và có task P1.
 */
const TASK_P0 = 'Phân tích yêu cầu và lập danh sách câu hỏi';
const QUESTION = 'Khách cần đăng nhập bằng Google không?';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(E2E_PM.email);
  await page.getByLabel('Mật khẩu').fill(E2E_PM.password);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByLabel(/Mã 6 số/).fill(totp(E2E_PM.totpSecret));
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).toHaveURL(/\/$/);
}

test('PM: đăng nhập 2FA → tạo dự án → duyệt task P0 → duyệt G1 → sang P1', async ({ page }) => {
  const code = `QA01-${Date.now().toString(36).toUpperCase()}`;
  await login(page);

  // 1. Wizard: tạo dự án, tải file yêu cầu lên kho S3 thật (presigned PUT từ trình duyệt).
  const next = () => page.getByRole('button', { name: 'Tiếp tục →' }).click();
  await page.getByRole('link', { name: 'Tạo dự án' }).click();
  await expect(page.getByRole('heading', { name: 'Bước 1/5 · Thông tin' })).toBeVisible();
  await page.getByLabel('Mã dự án').fill(code);
  await page.getByLabel('Tên dự án').fill('Đặt lịch online (QA-01)');
  await page.getByLabel('Mô tả ngắn').fill('Khách đặt lịch và thanh toán online.');
  await next();
  await expect(page.getByRole('heading', { name: 'Bước 2/5 · Yêu cầu' })).toBeVisible();
  await page.getByLabel('Chọn file yêu cầu').setInputFiles({
    name: 'yeu-cau.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Yêu cầu\n\nKhách đặt lịch spa, giữ chỗ, thanh toán online.\n'),
  });
  await next();
  await expect(page.getByRole('heading', { name: 'Bước 3/5 · Stack & Coolify' })).toBeVisible();
  await next();
  await expect(page.getByRole('heading', { name: 'Bước 4/5 · Agent & Budget' })).toBeVisible();
  await next();
  await expect(page.getByRole('heading', { name: 'Bước 5/5 · Xác nhận' })).toBeVisible();
  await page.getByRole('button', { name: 'Tạo & chạy' }).click();

  await expect(page.getByRole('heading', { name: `Đã tạo dự án ${code}` })).toBeVisible();
  await expect(page.getByText('Đã tạo repo GitHub')).toBeVisible();
  await expect(page.getByText('P0 · Intake đã vào hàng đợi (1 task)')).toBeVisible();
  await page.getByRole('link', { name: 'Mở dự án' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  const projectUrl = page.url();

  // 2. Runner giả nhận job từ queue, task sang chờ duyệt (Inbox tự làm mới 30 giây, nên nạp lại).
  await page.goto('/inbox');
  const item = page
    .getByRole('list', { name: 'Việc chờ duyệt' })
    .first()
    .getByRole('link', { name: new RegExp(TASK_P0) });
  await expect(async () => {
    await page.reload();
    await expect(item).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });

  // 3. Màn duyệt: artifact runner upload, tóm tắt, PR (GitHub giả), rồi duyệt.
  // 2 file = yeu-cau.md + mo-ta-du-an.md wizard sinh từ mô tả; runner giả đã tải cả hai từ Garage.
  await item.click();
  await expect(page.getByRole('heading', { name: TASK_P0, exact: true })).toBeVisible();
  await expect(page.getByText('Runner giả đã phân tích 2 file yêu cầu.')).toBeVisible();
  await expect(page.getByText(QUESTION).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Diff' }).click();
  await expect(page.getByRole('link', { name: 'Mở PR trên GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Duyệt & tiếp tục' }).click();
  await expect(page.getByText(/Đã duyệt/).first()).toBeVisible();

  // 4. Gate G1: mục tự động đã đạt (câu hỏi không blocking), PM tick 3 mục còn lại rồi approve.
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Gate G1 Yêu cầu: chờ anh duyệt' }).click();
  const dialog = page.getByRole('dialog', { name: /Gate G1/ });
  const approve = dialog.getByRole('button', { name: 'Approve G1' });
  await expect(approve).toBeDisabled();
  for (const label of [
    'Phạm vi in/out rõ ràng',
    'Có NFR (hiệu năng, bảo mật, khả dụng)',
    'Có tiêu chí nghiệm thu ở mức tổng quát',
  ]) {
    await dialog.getByLabel(label).check();
  }
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã approve G1' })).toBeVisible();

  // QA-02: KPI pilot tính từ dữ liệu thật: task P0 được duyệt ngay lần đầu.
  const pilot = page.getByRole('region', { name: 'Chỉ số pilot' });
  await expect(pilot.getByText('1/1 task duyệt ngay · mục tiêu ≥ 60%')).toBeVisible();
  await expect(pilot.getByText('$0.01', { exact: true })).toBeVisible();

  // 5. Dự án sang P1, task P1 được sinh.
  await expect(page.getByRole('listitem').filter({ hasText: 'P1 · Khởi động' })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await page.reload();
  await expect(page.getByText(/Viết Project Charter/).first()).toBeVisible();
});
