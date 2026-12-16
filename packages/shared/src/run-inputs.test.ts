import { describe, expect, it } from 'vitest';
import {
  ORIGINAL_DIR,
  QA_FILE,
  renderQaMarkdown,
  requirementLocalNames,
  runInputsSchema,
} from './run-inputs.js';

const ID1 = '01a27d78-9a7f-70de-b91f-8602e12eeaf0';
const ID2 = '01a27d78-9a7f-70de-b91f-8602e12eeaf1';
const SHA = 'a'.repeat(64);

describe('requirementLocalNames (SKL-02): tên file trong docs/requirements/original/', () => {
  it('bỏ dấu, chữ thường, ký tự lạ thành -, giữ đuôi', () => {
    const m = requirementLocalNames([{ id: ID1, filename: 'Yêu cầu Hệ thống (v2).PDF' }]);
    expect(m.get(ID1)).toBe('yeu-cau-he-thong-v2.pdf');
  });

  it('trùng tên → thêm 8 ký tự đầu của id; đường dẫn lạ không thoát ra ngoài', () => {
    const m = requirementLocalNames([
      { id: ID1, filename: 'brief.md' },
      { id: ID2, filename: 'Brief.md' },
      { id: '01a27d78-0000-70de-b91f-8602e12eeaf2', filename: '../../etc/passwd' },
      { id: '01a27d78-1111-70de-b91f-8602e12eeaf3', filename: '...' },
    ]);
    expect(m.get(ID1)).toBe('brief.md');
    expect(m.get(ID2)).toBe('brief-01a27d78.md');
    expect(m.get('01a27d78-0000-70de-b91f-8602e12eeaf2')).toBe('etc-passwd');
    expect(m.get('01a27d78-1111-70de-b91f-8602e12eeaf3')).toBe('file-01a27d78');
    for (const v of m.values()) expect(v).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
  });

  it('thư mục và file Q&A cố định', () => {
    expect(ORIGINAL_DIR).toBe('docs/requirements/original');
    expect(QA_FILE).toBe('docs/requirements/qa.md');
  });
});

describe('runInputsSchema', () => {
  const file = {
    id: ID1,
    filename: 'Brief.pdf',
    path: 'brief.pdf',
    contentType: 'application/pdf',
    size: 10,
    sha256: SHA,
    url: 'https://s3.example/x?sig=1',
  };
  const q = { id: ID2, text: 'SSO?', blocking: true, status: 'answered', answer: 'Có' };

  it('hợp lệ; mặc định rỗng', () => {
    expect(runInputsSchema.parse({ requirementFiles: [file], questions: [q] })).toEqual({
      requirementFiles: [file],
      questions: [q],
    });
    expect(runInputsSchema.parse({})).toEqual({ requirementFiles: [], questions: [] });
  });

  it('path chứa / hoặc .. , sha256 sai → lỗi', () => {
    for (const path of ['../x.pdf', 'a/b.pdf', '.hidden', '']) {
      expect(runInputsSchema.safeParse({ requirementFiles: [{ ...file, path }] }).success).toBe(
        false,
      );
    }
    expect(
      runInputsSchema.safeParse({ requirementFiles: [{ ...file, sha256: 'xyz' }] }).success,
    ).toBe(false);
  });
});

describe('renderQaMarkdown (SKL-02): Q&A cho agent', () => {
  it('nhóm: blocking chưa trả lời, chưa trả lời, đã trả lời; có id để agent không hỏi lại', () => {
    const md = renderQaMarkdown([
      { id: ID1, text: 'Thanh toán qua cổng nào?', blocking: true, status: 'sent', answer: null },
      { id: ID2, text: 'Có app mobile không?', blocking: false, status: 'open', answer: null },
      {
        id: '01a27d78-9a7f-70de-b91f-8602e12eeaf9',
        text: 'Bao nhiêu người dùng?',
        blocking: true,
        status: 'answered',
        answer: 'Khoảng 500\nđồng thời 50',
      },
    ]);
    expect(md).toContain('# Hỏi & đáp yêu cầu');
    const iBlock = md.indexOf('## Blocking, chưa có câu trả lời');
    const iOpen = md.indexOf('## Chưa có câu trả lời');
    const iDone = md.indexOf('## Đã trả lời');
    expect(iBlock).toBeGreaterThan(0);
    expect(iOpen).toBeGreaterThan(iBlock);
    expect(iDone).toBeGreaterThan(iOpen);
    expect(md).toContain(`- **Thanh toán qua cổng nào?** \`${ID1.slice(0, 8)}\``);
    expect(md).toContain('  > Khoảng 500\n  > đồng thời 50');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('không có câu hỏi → ghi rõ', () => {
    expect(renderQaMarkdown([])).toContain('Chưa có câu hỏi nào.');
  });
});
