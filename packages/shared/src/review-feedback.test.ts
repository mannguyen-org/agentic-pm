import { describe, expect, it } from 'vitest';
import {
  buildFeedbackMarkdown,
  describeAnchor,
  reviewAnchorSchema,
  type FeedbackRound,
} from './index.js';

describe('reviewAnchorSchema: vị trí comment (lựa chọn 3a)', () => {
  it.each([
    [{ line: 12 }],
    [{ from: 3, to: 8 }],
    [{ from: 4, to: 4, quote: 'đoạn trích' }],
    [{ region: { x: 10, y: 20, w: 30, h: 40 } }],
    [{ region: { x: 0, y: 0, w: 100, h: 100 } }],
  ])('hợp lệ: %j', (a) => {
    expect(reviewAnchorSchema.safeParse(a).success).toBe(true);
  });

  it.each([
    [{}],
    [{ line: 0 }],
    [{ line: 1.5 }],
    [{ from: 8, to: 3 }],
    [{ region: { x: 90, y: 0, w: 20, h: 10 } }],
    [{ region: { x: -1, y: 0, w: 10, h: 10 } }],
    [{ line: 2, region: { x: 0, y: 0, w: 1, h: 1 } }],
    [{ line: 2, quote: 'x'.repeat(501) }],
    [{ line: 2, extra: true }],
  ])('không hợp lệ: %j', (a) => {
    expect(reviewAnchorSchema.safeParse(a).success).toBe(false);
  });
});

describe('describeAnchor', () => {
  it('dòng, khoảng dòng, vùng, không có vị trí', () => {
    expect(describeAnchor({ line: 12 })).toBe('dòng 12');
    expect(describeAnchor({ from: 3, to: 8 })).toBe('dòng 3–8');
    expect(describeAnchor({ from: 4, to: 4 })).toBe('dòng 4');
    expect(describeAnchor({ region: { x: 10, y: 20, w: 30, h: 40 } })).toBe(
      'vùng x 10%, y 20%, rộng 30%, cao 40%',
    );
    expect(describeAnchor(null)).toBe('chung');
  });
});

const R1: FeedbackRound = {
  reviewer: 'pm:man@example.com',
  decidedAt: new Date('2026-12-15T02:00:00Z'),
  feedback: 'Thiếu NFR bảo mật',
  comments: [
    {
      artifact: { path: 'requirements/analysis.md', version: 1 },
      anchor: { line: 12 },
      body: 'Ghi rõ SLA',
    },
    {
      artifact: { path: 'requirements/analysis.md', version: 1 },
      anchor: { from: 3, to: 8, quote: 'Phạm vi' },
      body: 'Tách in/out',
    },
    {
      artifact: { path: 'mock/login.html', version: 2 },
      anchor: { region: { x: 10, y: 20, w: 30, h: 40 } },
      body: 'Nút đăng nhập quá nhỏ',
    },
    { artifact: null, anchor: null, body: 'Viết ngắn hơn\nbỏ phần lặp' },
  ],
};
const R2: FeedbackRound = {
  reviewer: 'pm:man@example.com',
  decidedAt: new Date('2026-12-16T02:00:00Z'),
  feedback: null,
  comments: [{ artifact: null, anchor: null, body: 'Vẫn thiếu SLA' }],
};

describe('buildFeedbackMarkdown: đóng gói feedback cho lần chạy sau (DoD API-06)', () => {
  it('không có vòng nào → chuỗi rỗng', () => {
    expect(buildFeedbackMarkdown('Phân tích', [])).toBe('');
  });

  it('chứa đủ feedback, mọi comment, đường dẫn artifact, phiên bản và vị trí', () => {
    const md = buildFeedbackMarkdown('Phân tích yêu cầu', [R1]);
    expect(md).toMatch(/^# Feedback của PM cho task "Phân tích yêu cầu"/);
    for (const s of [
      'Thiếu NFR bảo mật',
      'Ghi rõ SLA',
      'Tách in/out',
      'Nút đăng nhập quá nhỏ',
      '`requirements/analysis.md` (v1)',
      '`mock/login.html` (v2)',
      'dòng 12',
      'dòng 3–8',
      '> Phạm vi',
      'vùng x 10%, y 20%, rộng 30%, cao 40%',
      'Nhận xét chung',
      '2026-12-15',
    ]) {
      expect(md).toContain(s);
    }
    // comment nhiều dòng vẫn nằm trong cùng mục danh sách
    expect(md).toContain('Viết ngắn hơn\n  bỏ phần lặp');
  });

  it('nhóm comment theo artifact: mỗi artifact một tiêu đề', () => {
    const md = buildFeedbackMarkdown('T', [R1]);
    expect(md.match(/`requirements\/analysis.md`/g)).toHaveLength(1);
  });

  it('nhiều vòng (2a): mới nhất trước, đánh số theo thứ tự thời gian', () => {
    const md = buildFeedbackMarkdown('T', [R1, R2]);
    expect(md.indexOf('Vòng 2 (mới nhất)')).toBeGreaterThan(-1);
    expect(md.indexOf('Vòng 2')).toBeLessThan(md.indexOf('Vòng 1'));
    expect(md.indexOf('Vẫn thiếu SLA')).toBeLessThan(md.indexOf('Thiếu NFR bảo mật'));
    // thứ tự đầu vào không quan trọng
    expect(buildFeedbackMarkdown('T', [R2, R1])).toBe(md);
  });

  it('vòng không có feedback chung thì không in dòng trống', () => {
    const md = buildFeedbackMarkdown('T', [R2]);
    expect(md).not.toContain('**Nhận xét tổng quát:**');
  });
});
