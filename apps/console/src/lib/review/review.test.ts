import { describe, expect, it } from 'vitest';
import {
  buildDecision,
  decisionError,
  markdownBlocks,
  parsePatch,
  viewerKind,
  type DraftComment,
} from './review';

describe('markdownBlocks: chia artifact thành đoạn có số dòng nguồn để comment', () => {
  const src = [
    '# PRD', // 1
    '', // 2
    'Mục tiêu: đặt lịch', // 3
    'trong 2 phút.', // 4
    '', // 5
    '- một', // 6
    '- hai', // 7
    '', // 8
    '```mermaid', // 9
    'graph TD', // 10
    '', // 11
    'A-->B', // 12
    '```', // 13
    '## Rủi ro', // 14
    '| a | b |', // 15
    '|---|---|', // 16
  ].join('\n');

  it('đoạn cách nhau bởi dòng trống; heading đứng riêng; code giữ nguyên kể cả dòng trống', () => {
    expect(markdownBlocks(src)).toEqual([
      { from: 1, to: 1, text: '# PRD', mermaid: false },
      { from: 3, to: 4, text: 'Mục tiêu: đặt lịch\ntrong 2 phút.', mermaid: false },
      { from: 6, to: 7, text: '- một\n- hai', mermaid: false },
      { from: 9, to: 13, text: '```mermaid\ngraph TD\n\nA-->B\n```', mermaid: true },
      { from: 14, to: 14, text: '## Rủi ro', mermaid: false },
      { from: 15, to: 16, text: '| a | b |\n|---|---|', mermaid: false },
    ]);
  });

  it('CRLF và code chưa đóng đến hết file', () => {
    expect(markdownBlocks('a\r\n\r\n```ts\r\nx')).toEqual([
      { from: 1, to: 1, text: 'a', mermaid: false },
      { from: 3, to: 4, text: '```ts\nx', mermaid: false },
    ]);
  });

  it('file rỗng → không có đoạn', () => {
    expect(markdownBlocks('\n\n')).toEqual([]);
  });
});

describe('viewerKind', () => {
  it.each([
    ['docs/prd.md', 'markdown'],
    ['docs/PRD.MARKDOWN', 'markdown'],
    ['docs/flow.mmd', 'mermaid'],
    ['openapi.yaml', 'text'],
    ['features/a.feature', 'text'],
  ])('%s → %s', (path, kind) => {
    expect(viewerKind(path)).toBe(kind);
  });
});

describe('parsePatch: diff PR theo dòng, có số dòng cũ/mới', () => {
  it('hunk, thêm, xoá, giữ nguyên', () => {
    expect(
      parsePatch('@@ -3,2 +3,3 @@ title\n a\n-b\n+c\n+d\n\\ No newline at end of file'),
    ).toEqual([
      { kind: 'hunk', text: '@@ -3,2 +3,3 @@ title', old: null, new: null },
      { kind: 'ctx', text: 'a', old: 3, new: 3 },
      { kind: 'del', text: 'b', old: 4, new: null },
      { kind: 'add', text: 'c', old: null, new: 4 },
      { kind: 'add', text: 'd', old: null, new: 5 },
    ]);
  });

  it('nhiều hunk; hunk một dòng không có số đếm', () => {
    const lines = parsePatch('@@ -1 +1 @@\n-x\n+y\n@@ -10,1 +10,1 @@\n z');
    expect(lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ['hunk', null, null],
      ['del', 1, null],
      ['add', null, 1],
      ['hunk', null, null],
      ['ctx', 10, 10],
    ]);
  });
});

describe('quyết định duyệt', () => {
  const c: DraftComment = {
    artifactId: 'a1',
    from: 3,
    to: 4,
    quote: 'Mục tiêu',
    body: '  Giữ chỗ 15 phút  ',
  };

  it('approve luôn được; reject cần lý do; yêu cầu sửa cần nhận xét hoặc comment', () => {
    expect(decisionError('approve', '', [])).toBeNull();
    expect(decisionError('reject', '  ', [c])).toBe('Cần ghi lý do từ chối');
    expect(decisionError('reject', 'Sai hướng', [])).toBeNull();
    expect(decisionError('changes', '', [])).toBe('Cần ghi cần sửa gì hoặc thêm comment');
    expect(decisionError('changes', '', [c])).toBeNull();
    expect(decisionError('changes', 'Sửa X', [])).toBeNull();
  });

  it('feedback quá dài → báo lỗi', () => {
    expect(decisionError('approve', 'x'.repeat(20_001), [])).toBe('Nhận xét tối đa 20.000 ký tự');
  });

  it('gói body: bỏ khoảng trắng thừa, anchor 1 dòng hay khoảng dòng, cắt quote 500 ký tự', () => {
    const one: DraftComment = { ...c, from: 7, to: 7, quote: 'q'.repeat(600) };
    expect(buildDecision('  Giữ chỗ  ', [c, one])).toEqual({
      feedback: 'Giữ chỗ',
      comments: [
        {
          artifactId: 'a1',
          anchor: { from: 3, to: 4, quote: 'Mục tiêu' },
          body: 'Giữ chỗ 15 phút',
        },
        { artifactId: 'a1', anchor: { line: 7, quote: 'q'.repeat(500) }, body: 'Giữ chỗ 15 phút' },
      ],
    });
  });

  it('không có gì → body rỗng (approve không kèm nhận xét)', () => {
    expect(buildDecision('   ', [])).toEqual({});
  });
});
