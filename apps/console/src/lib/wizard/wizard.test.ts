import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_BYTES,
  briefFile,
  checkFile,
  emptyWizard,
  toCreateProject,
  validateStep,
  type WizardState,
} from './wizard';

const filled = (): WizardState => {
  const s = emptyWizard();
  s.info = {
    code: 'BOOKING-SPA',
    name: 'Đặt lịch online cho Lotus Spa',
    customerName: 'Lotus Spa',
    customerEmail: 'contact@lotus.test',
    targetDate: '2027-03-31',
    description: 'Khách đặt lịch, giữ chỗ, thanh toán online.',
  };
  return s;
};

describe('validateStep', () => {
  it('bước 1: mã đúng định dạng, tên bắt buộc, email hợp lệ nếu có', () => {
    const s = emptyWizard();
    expect(validateStep(1, s)).toMatchObject({
      code: expect.any(String),
      name: expect.any(String),
    });
    s.info.code = 'booking';
    s.info.name = 'X';
    expect(validateStep(1, s)).toHaveProperty('code');
    s.info.code = 'BOOKING-SPA';
    s.info.customerEmail = 'không-phải-email';
    expect(validateStep(1, s)).toHaveProperty('customerEmail');
    s.info.customerEmail = '';
    expect(validateStep(1, s)).toEqual({});
  });

  it('bước 1: email khách cần tên khách', () => {
    const s = filled();
    s.info.customerName = '';
    expect(validateStep(1, s)).toHaveProperty('customerName');
  });

  it('bước 2: cần ít nhất một file hoặc mô tả ngắn', () => {
    const s = filled();
    s.info.description = '';
    expect(validateStep(2, s)).toHaveProperty('files');
    s.info.description = 'Có mô tả';
    expect(validateStep(2, s)).toEqual({});
  });

  it('bước 4: ngân sách token phải là số dương khi không chọn không giới hạn', () => {
    const s = filled();
    s.budget = { unlimited: false, millionTokens: 0 };
    expect(validateStep(4, s)).toHaveProperty('millionTokens');
    s.budget = { unlimited: true, millionTokens: 0 };
    expect(validateStep(4, s)).toEqual({});
  });
});

describe('checkFile', () => {
  it('nhận PDF, DOCX, MD, TXT, ảnh ≤ 50 MB; MD không có MIME thì đoán theo đuôi', () => {
    expect(checkFile({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toEqual({
      ok: true,
      contentType: 'application/pdf',
    });
    expect(checkFile({ name: 'notes.md', type: '', size: 10 })).toEqual({
      ok: true,
      contentType: 'text/markdown',
    });
    expect(checkFile({ name: 'a.exe', type: 'application/x-msdownload', size: 10 })).toMatchObject({
      ok: false,
    });
    expect(
      checkFile({ name: 'a.pdf', type: 'application/pdf', size: MAX_FILE_BYTES + 1 }),
    ).toMatchObject({
      ok: false,
    });
    expect(checkFile({ name: 'rong.txt', type: 'text/plain', size: 0 })).toMatchObject({
      ok: false,
    });
  });
});

describe('briefFile (2a)', () => {
  it('sinh mo-ta-du-an.md gồm tên, khách, hạn, mô tả', async () => {
    const f = briefFile(filled().info);
    expect(f?.name).toBe('mo-ta-du-an.md');
    const text = await f?.text();
    expect(text).toContain('# BOOKING-SPA · Đặt lịch online cho Lotus Spa');
    expect(text).toContain('Lotus Spa');
    expect(text).toContain('31/03/2027');
    expect(text).toContain('thanh toán online');
  });

  it('không có mô tả và hạn → không sinh file', () => {
    const s = filled();
    s.info.description = '';
    s.info.targetDate = '';
    expect(briefFile(s.info)).toBeNull();
  });
});

describe('toCreateProject', () => {
  it('giữ P0 ở draft, khách mới, stack vào techStack, ngân sách token', () => {
    const s = filled();
    s.budget = { unlimited: false, millionTokens: 5 };
    const dto = toCreateProject(s);
    expect(dto).toMatchObject({
      code: 'BOOKING-SPA',
      name: 'Đặt lịch online cho Lotus Spa',
      customer: { name: 'Lotus Spa', contactEmail: 'contact@lotus.test' },
      tokenBudget: 5_000_000,
      bootstrapRepo: true,
      startFirstPhase: false,
    });
    expect(dto.techStack).toMatchObject({
      database: 'postgres-16',
      environments: ['preview', 'staging', 'production'],
      source: 'wizard',
    });
  });

  it('không có khách → không gửi customer; không giới hạn → tokenBudget null', () => {
    const s = filled();
    s.info.customerName = '';
    s.info.customerEmail = '';
    s.budget = { unlimited: true, millionTokens: 5 };
    const dto = toCreateProject(s);
    expect(dto).not.toHaveProperty('customer');
    expect(dto.tokenBudget).toBeNull();
  });
});
