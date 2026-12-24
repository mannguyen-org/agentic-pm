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

const column = (page: Page, title: string) =>
  page.getByRole('region', { name: new RegExp(`^${title} \\(\\d+\\)$`) });

test('DoD: trạng thái task và gate tự cập nhật, không reload', async ({ page }) => {
  test.slow();
  const api = await mockApi(page);
  await login(page);
  await page.goto('/projects/p1');
  await expect(
    page.getByRole('heading', { name: 'CRM-ACME · Hệ thống CRM cho ACME' }),
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(column(page, 'Đang chạy').getByText('Viết PRD')).toBeVisible();
  await expect(column(page, 'Cần sửa').getByText('quá giờ')).toBeVisible();
  await expect(column(page, 'Chờ').getByText('draft')).toBeVisible();

  // Server đổi trạng thái: PRD chờ duyệt, phase P1 chờ gate G2.
  const reloads: string[] = [];
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) reloads.push(f.url());
  });
  const prd = api.detail.tasks.find((t) => t.id === 't1');
  if (prd) prd.status = 'awaiting_review';
  const p1 = api.detail.project.phases[1];
  if (p1) p1.status = 'awaiting_gate';

  await expect(column(page, 'Chờ duyệt').getByText('Viết PRD')).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole('button', { name: /Gate G2 Khởi động: chờ anh duyệt/ }),
  ).toBeVisible();
  expect(reloads).toEqual([]);
});

test('Approve gate: checklist tick tay rồi mới approve được', async ({ page }) => {
  const api = await mockApi(page);
  const p1 = api.detail.project.phases[1];
  if (p1) p1.status = 'awaiting_gate';
  await login(page);
  await page.goto('/projects/p1');

  await page.getByRole('button', { name: /Gate G2 Khởi động/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Gate G2 · Khởi động' });
  await expect(dialog.getByText('Chưa tick: PM đã đọc PRD')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Approve G2' })).toBeDisabled();
  await expect(dialog.getByLabel(/Đủ tài liệu khởi động/)).toBeDisabled();

  await dialog.getByLabel('PM đã đọc PRD').check();
  await expect(dialog.getByRole('button', { name: 'Approve G2' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Approve G2' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Đã approve G2' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: 'P2 · Thiết kế' })).toHaveAttribute(
    'aria-current',
    'step',
  );
  expect(api.detailCalls).toEqual(['tick:pm-read:true', 'approve:G2']);
});

test('Gate: yêu cầu làm lại task đã duyệt nhầm, có nhận xét bắt buộc', async ({ page }) => {
  const api = await mockApi(page);
  const p1 = api.detail.project.phases[1];
  if (p1) p1.status = 'awaiting_gate';
  for (const t of api.detail.tasks) if (t.phase === 'P1') t.status = 'approved';
  await login(page);
  await page.goto('/projects/p1');

  await page.getByRole('button', { name: /Gate G2 Khởi động/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Gate G2 · Khởi động' });
  await dialog.getByRole('button', { name: 'Yêu cầu làm lại…' }).click();
  const send = dialog.getByRole('button', { name: /Yêu cầu làm lại \(/ });
  await expect(send).toBeDisabled();
  await expect(dialog.getByText('Chọn ít nhất 1 task cần làm lại')).toBeVisible();
  await expect(dialog.getByLabel('Phân tích yêu cầu')).toHaveCount(0); // task P0 không có ở G2

  await dialog.getByLabel('Viết PRD').check();
  await expect(send).toBeDisabled();
  await dialog.getByLabel('Nhận xét cho agent (bắt buộc)').fill('Thiếu baseline, viết lại PRD');
  await expect(send).toHaveText('Yêu cầu làm lại (1)');
  await send.click();

  await expect(
    page.getByRole('status').filter({ hasText: 'Đã yêu cầu làm lại ở G2' }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(api.detailCalls).toEqual(['rework:G2:t1:Thiếu baseline, viết lại PRD']);
  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(page.getByText('[G2] Làm lại: Viết PRD')).toBeVisible();
});

test('Tạm dừng có xác nhận, chạy tiếp, Run now', async ({ page }) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/projects/p1');

  await page.getByRole('button', { name: /Run now/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã đưa 1 task P0' })).toBeVisible();
  expect(api.wizardCalls).toContain('start');

  await page.getByRole('button', { name: 'Tạm dừng' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tạm dừng CRM-ACME?' });
  await dialog.getByRole('button', { name: 'Tạm dừng' }).click();
  await expect(page.getByText('tạm dừng', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Run now/ })).toBeDisabled();

  await page.getByRole('button', { name: 'Chạy tiếp' }).click();
  await expect(page.getByText('đang chạy', { exact: true })).toBeVisible();
  expect(api.detailCalls).toEqual(['status:paused', 'status:active']);
});

test('Yêu cầu & Q&A: tải thêm file, ghi câu trả lời của khách; Artifacts theo thư mục', async ({
  page,
}) => {
  const api = await mockApi(page);
  await login(page);
  await page.goto('/projects/p1');

  await page.getByRole('tab', { name: 'Yêu cầu & Q&A' }).click();
  await expect(
    page.getByRole('list', { name: 'Tài liệu đã có' }).getByText('mo-ta-du-an.md'),
  ).toBeVisible();
  await page.getByLabel('Chọn file yêu cầu').setInputFiles({
    name: 'bo-sung.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 bo sung'),
  });
  await page.getByRole('button', { name: 'Tải lên' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Đã tải thêm tài liệu yêu cầu' }),
  ).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Tài liệu đã có' }).getByText('bo-sung.pdf'),
  ).toBeVisible();
  expect(api.wizardCalls).toEqual([
    'presign:bo-sung.pdf',
    'put:bo-sung.pdf',
    'complete:bo-sung.pdf',
  ]);

  await page.getByRole('button', { name: 'Đánh dấu đã gửi khách' }).click();
  await expect(page.getByText('đã gửi khách')).toBeVisible();
  await page.getByLabel(/Câu trả lời của khách/).fill('Có, dùng Google Workspace của ACME');
  await page.getByRole('button', { name: 'Lưu câu trả lời' }).click();
  await expect(page.getByText('Có, dùng Google Workspace của ACME')).toBeVisible();
  expect(api.detailCalls).toEqual(['send:q1', 'answer:q1']);

  await page.getByRole('tab', { name: 'Artifacts' }).click();
  await expect(
    page.getByRole('region', { name: 'Thư mục docs/00-intake' }).getByText('analysis.md'),
  ).toBeVisible();
  await expect(page.getByText('tài liệu · v2 (2 version) · P0 · Phân tích yêu cầu')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Thư mục docs/01-kickoff' }).getByText('chưa duyệt'),
  ).toBeVisible();

  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page.getByText('Tab này có ở UI-08.')).toBeVisible();
});

test('QA-02: Tổng quan có chỉ số pilot; trượt mục tiêu chờ duyệt thì báo', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto('/projects/p1');
  const pilot = page.getByRole('region', { name: 'Chỉ số pilot' });
  await expect(pilot.getByText('75%')).toBeVisible();
  await expect(pilot.getByText('3/4 task duyệt ngay · mục tiêu ≥ 60%')).toBeVisible();
  await expect(pilot.getByText('14,5 giờ')).toBeVisible();
  await expect(pilot.getByText('lâu nhất 30 giờ · 3 lần quá 12 giờ · 2 đang chờ')).toBeVisible();
  await expect(pilot.getByText('$6.2')).toBeVisible();
  await expect(pilot.getByText('7 run · 1 lỗi · P0 $1.4 · P1 $4.8')).toBeVisible();
});

test('Dự án không tồn tại: báo rõ, có đường về Dashboard', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.goto('/projects/khong-co');
  await expect(page.getByRole('heading', { name: 'Không có dự án này' })).toBeVisible();
});
