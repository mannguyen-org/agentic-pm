/** Chính sách upload tài liệu yêu cầu (API-03, lựa chọn 4a). */

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** content type → đuôi file hợp lệ. */
export const ALLOWED_UPLOAD_TYPES: Readonly<Record<string, readonly string[]>> = {
  'application/pdf': ['pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'text/markdown': ['md', 'markdown'],
  'text/plain': ['txt'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
};

export type UploadCheck =
  { ok: true; contentType: string; safeName: string } | { ok: false; reason: string };

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
};

const baseName = (name: string): string => name.split(/[/\\]/).pop() ?? '';

export function checkUpload(input: {
  filename: string;
  contentType: string;
  size: number;
}): UploadCheck {
  const contentType = input.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  const exts = ALLOWED_UPLOAD_TYPES[contentType];
  if (!exts) {
    return {
      ok: false,
      reason: 'Loại file không được hỗ trợ (PDF, DOCX, MD, TXT, PNG, JPG, WEBP)',
    };
  }
  if (!exts.includes(extOf(baseName(input.filename)))) {
    return { ok: false, reason: 'Đuôi file không khớp loại file' };
  }
  if (!Number.isInteger(input.size) || input.size <= 0) {
    return { ok: false, reason: 'File rỗng' };
  }
  if (input.size > MAX_UPLOAD_BYTES) {
    return { ok: false, reason: 'File vượt quá 50 MB' };
  }
  return { ok: true, contentType, safeName: sanitizeFilename(input.filename) };
}

/** Tên an toàn cho object key: ASCII [A-Za-z0-9._-], bỏ dấu, ≤ 100 ký tự, giữ đuôi. */
export function sanitizeFilename(name: string): string {
  const base = baseName(name);
  const ext = extOf(base);
  const stem = ext ? base.slice(0, -(ext.length + 1)) : base;
  const ascii = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '');
  const safeExt = ascii(ext).toLowerCase();
  const room = 100 - (safeExt ? safeExt.length + 1 : 0);
  const safeStem =
    ascii(stem)
      .slice(0, room)
      .replace(/[-.]+$/, '') || 'file';
  return safeExt ? `${safeStem}.${safeExt}` : safeStem;
}

/** Tên hiển thị: giữ Unicode, bỏ đường dẫn và ký tự điều khiển, ≤ 255 ký tự. */
export function displayFilename(name: string): string {
  const clean = baseName(name)
    // eslint-disable-next-line no-control-regex -- cố ý loại ký tự điều khiển
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .normalize('NFC');
  return (clean || 'file').slice(0, 255);
}

export function requirementObjectKey(projectId: string, fileId: string, safeName: string): string {
  return `projects/${projectId}/requirements/${fileId}/${safeName}`;
}
