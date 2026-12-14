import { describe, expect, it } from 'vitest';
import {
  checkUpload,
  displayFilename,
  MAX_UPLOAD_BYTES,
  requirementObjectKey,
  sanitizeFilename,
} from './upload-policy.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('checkUpload: loại file và dung lượng (lựa chọn 4a)', () => {
  it.each([
    ['yeu-cau.pdf', 'application/pdf'],
    ['SRS.docx', DOCX],
    ['notes.md', 'text/markdown'],
    ['notes.txt', 'text/plain'],
    ['wire.png', 'image/png'],
    ['wire.JPG', 'image/jpeg'],
    ['wire.jpeg', 'image/jpeg'],
    ['wire.webp', 'image/webp'],
  ])('cho phép %s (%s)', (filename, contentType) => {
    expect(checkUpload({ filename, contentType, size: 1000 })).toMatchObject({ ok: true });
  });

  it.each([
    ['data.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['run.exe', 'application/octet-stream'],
    ['page.html', 'text/html'],
    ['vector.svg', 'image/svg+xml'],
  ])('từ chối loại không nằm trong danh sách: %s', (filename, contentType) => {
    expect(checkUpload({ filename, contentType, size: 1000 })).toMatchObject({ ok: false });
  });

  it('đuôi file phải khớp content type', () => {
    expect(checkUpload({ filename: 'a.pdf', contentType: 'image/png', size: 10 })).toMatchObject({
      ok: false,
    });
  });

  it('tối đa 50 MB, phải > 0 byte', () => {
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    const f = { filename: 'a.pdf', contentType: 'application/pdf' };
    expect(checkUpload({ ...f, size: MAX_UPLOAD_BYTES })).toMatchObject({ ok: true });
    expect(checkUpload({ ...f, size: MAX_UPLOAD_BYTES + 1 })).toMatchObject({ ok: false });
    expect(checkUpload({ ...f, size: 0 })).toMatchObject({ ok: false });
  });

  it('content type có tham số (charset) vẫn nhận', () => {
    expect(
      checkUpload({ filename: 'a.md', contentType: 'text/markdown; charset=utf-8', size: 5 }),
    ).toMatchObject({ ok: true, contentType: 'text/markdown' });
  });
});

describe('tên file', () => {
  it('sanitizeFilename: bỏ đường dẫn, bỏ dấu tiếng Việt, chỉ giữ [A-Za-z0-9._-]', () => {
    expect(sanitizeFilename('../../etc/Yêu cầu đợt 1.pdf')).toBe('Yeu-cau-dot-1.pdf');
    expect(sanitizeFilename('C:\\Users\\a\\Đặc tả (v2).docx')).toBe('Dac-ta-v2.docx');
    expect(sanitizeFilename('...pdf')).toBe('file.pdf');
  });

  it('sanitizeFilename: tối đa 100 ký tự, giữ đuôi', () => {
    const s = sanitizeFilename(`${'a'.repeat(300)}.pdf`);
    expect(s.length).toBeLessThanOrEqual(100);
    expect(s.endsWith('.pdf')).toBe(true);
  });

  it('displayFilename: giữ tiếng Việt, bỏ đường dẫn và ký tự điều khiển, ≤ 255', () => {
    expect(displayFilename('a/b/Yêu cầu\u0000.pdf')).toBe('Yêu cầu.pdf');
    expect(displayFilename(`${'x'.repeat(400)}.pdf`).length).toBeLessThanOrEqual(255);
  });

  it('requirementObjectKey: projects/<project>/requirements/<file>/<tên an toàn>', () => {
    expect(requirementObjectKey('p1', 'f1', 'a.pdf')).toBe('projects/p1/requirements/f1/a.pdf');
  });
});
