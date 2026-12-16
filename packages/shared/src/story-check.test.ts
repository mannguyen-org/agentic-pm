import { describe, expect, it } from 'vitest';
import {
  STORIES_DIR,
  STORY_CHECK_SKILLS,
  checkFeature,
  storyCheckMarkdown,
  storyCheckSchema,
  storyMetrics,
  summarizeStories,
} from './story-check.js';

const GOOD = `# language: en
@must
Feature: Đặt hàng không cần tài khoản
  Là khách vãng lai, tôi muốn đặt hàng chỉ với SĐT để mua nhanh.

  Background:
    Given giỏ hàng có 1 sản phẩm còn hàng

  Scenario: Đặt hàng COD thành công
    When khách nhập tên, SĐT, địa chỉ và chọn COD
    And bấm "Đặt hàng"
    Then đơn được tạo ở trạng thái "Chờ xác nhận"
    And khách nhận email xác nhận

  @should
  Scenario Outline: SĐT không hợp lệ
    Given khách ở bước thanh toán
    When khách nhập SĐT "<sdt>"
    Then hệ thống báo "Số điện thoại không hợp lệ"

    Examples:
      | sdt     |
      | 123     |
      | abcdefg |
`;

describe('checkFeature (SKL-03): mỗi story có acceptance criteria Given/When/Then', () => {
  it('file chuẩn: Background góp Given, And kế thừa từ khoá trước, Outline + Examples', () => {
    const c = checkFeature('docs/01-kickoff/stories/dat-hang.feature', GOOD);
    expect(c.ok).toBe(true);
    expect(c.feature).toBe('Đặt hàng không cần tài khoản');
    expect(c.moscow).toBe('must');
    expect(c.scenarios).toHaveLength(2);
    expect(c.scenarios[0]).toMatchObject({
      name: 'Đặt hàng COD thành công',
      given: true,
      when: true,
      then: true,
    });
    expect(c.problems).toEqual([]);
    expect(c.warnings).toEqual([]);
  });

  it('scenario thiếu When/Then → không đạt, nêu tên + dòng', () => {
    const c = checkFeature(
      'a.feature',
      `@could
Feature: Lọc sản phẩm
  Scenario: Lọc theo size
    Given danh mục có 10 sản phẩm
    Then chỉ hiện sản phẩm size M
  Scenario: Lọc theo màu
    Given danh mục có 10 sản phẩm
`,
    );
    expect(c.ok).toBe(false);
    expect(c.problems).toEqual([
      'Scenario "Lọc theo size" (dòng 3) thiếu When',
      'Scenario "Lọc theo màu" (dòng 6) thiếu When, Then',
    ]);
  });

  it('không có Feature / không có Scenario → không đạt', () => {
    expect(
      checkFeature('x.feature', 'Scenario: a\n  Given a\n  When b\n  Then c\n').problems,
    ).toContain('thiếu dòng "Feature:"');
    const c = checkFeature('y.feature', '@must\nFeature: Trống\n  Mô tả thôi\n');
    expect(c.ok).toBe(false);
    expect(c.problems).toEqual(['chưa có Scenario nào (acceptance criteria)']);
  });

  it('từ khoá trong docstring, bảng, comment không tính; "* " kế thừa như And', () => {
    const c = checkFeature(
      'z.feature',
      `@must
Feature: Ghi chú
  Scenario: Docstring
    Given ghi chú:
      """
      When đây chỉ là chữ
      Then cũng vậy
      """
    # When comment không tính
    | When | bảng |
    * thêm một điều kiện
`,
    );
    expect(c.scenarios[0]).toMatchObject({ given: true, when: false, then: false });
    expect(c.ok).toBe(false);
  });

  it('thiếu tag MoSCoW → cảnh báo, không làm trượt AC; tag ở mọi scenario cũng được', () => {
    const noTag = checkFeature(
      'n.feature',
      'Feature: A\n  Scenario: s\n    Given a\n    When b\n    Then c\n',
    );
    expect(noTag.ok).toBe(true);
    expect(noTag.moscow).toBeNull();
    expect(noTag.warnings).toEqual(['thiếu tag MoSCoW (@must / @should / @could / @wont)']);
    const perScenario = checkFeature(
      'p.feature',
      'Feature: A\n  @wont\n  Scenario: s\n    Given a\n    When b\n    Then c\n',
    );
    expect(perScenario.warnings).toEqual([]);
    expect(perScenario.moscow).toBe('wont');
  });

  it('Rule: nhóm scenario vẫn được đếm; Example: là bí danh của Scenario', () => {
    const c = checkFeature(
      'r.feature',
      `@must
Feature: Đổi trả
  Rule: trong 7 ngày
    Example: còn hạn
      Given đơn giao 3 ngày trước
      When khách yêu cầu đổi
      Then yêu cầu được nhận
`,
    );
    expect(c.ok).toBe(true);
    expect(c.scenarios).toHaveLength(1);
  });
});

describe('summarizeStories + metrics + PR body', () => {
  const good = checkFeature('docs/01-kickoff/stories/a.feature', GOOD);
  const bad = checkFeature(
    'docs/01-kickoff/stories/b.feature',
    'Feature: B\n  Scenario: s\n    Given a\n',
  );

  it('đếm story có đủ AC, gom lỗi theo file', () => {
    const s = summarizeStories([good, bad]);
    expect(s).toEqual({
      total: 2,
      withAc: 1,
      problems: [
        {
          path: 'docs/01-kickoff/stories/b.feature',
          message: 'Scenario "s" (dòng 2) thiếu When, Then',
        },
      ],
      warnings: [
        {
          path: 'docs/01-kickoff/stories/b.feature',
          message: 'thiếu tag MoSCoW (@must / @should / @could / @wont)',
        },
      ],
    });
    expect(storyCheckSchema.parse(s)).toEqual(s);
    expect(storyMetrics(s)).toEqual({ storiesTotal: 2, storiesWithoutAc: 1 });
  });

  it('chưa có file nào → 0 story, có lỗi nói rõ', () => {
    const s = summarizeStories([]);
    expect(s.total).toBe(0);
    expect(s.problems).toEqual([{ path: STORIES_DIR, message: 'chưa có file .feature nào' }]);
    expect(storyMetrics(s)).toEqual({ storiesTotal: 0, storiesWithoutAc: 0 });
  });

  it('schema chặn withAc > total và quá nhiều lỗi', () => {
    expect(
      storyCheckSchema.safeParse({ total: 1, withAc: 2, problems: [], warnings: [] }).success,
    ).toBe(false);
    const many = Array.from({ length: 201 }, () => ({ path: 'a', message: 'b' }));
    expect(
      storyCheckSchema.safeParse({ total: 1, withAc: 0, problems: many, warnings: [] }).success,
    ).toBe(false);
  });

  it('markdown cho PR: đạt / chưa đạt, liệt kê lỗi và cảnh báo', () => {
    expect(storyCheckMarkdown(summarizeStories([good]))).toEqual([
      '## Kiểm story (Gherkin)',
      '',
      '✅ 1/1 story có acceptance criteria Given/When/Then.',
      '',
    ]);
    expect(storyCheckMarkdown(summarizeStories([good, bad]))).toEqual([
      '## Kiểm story (Gherkin)',
      '',
      '❌ 1/2 story có acceptance criteria Given/When/Then. Mục G2 "stories_gherkin" chưa được tick.',
      '',
      '- `docs/01-kickoff/stories/b.feature`: Scenario "s" (dòng 2) thiếu When, Then',
      '',
      'Cảnh báo:',
      '- `docs/01-kickoff/stories/b.feature`: thiếu tag MoSCoW (@must / @should / @could / @wont)',
      '',
    ]);
  });

  it('chỉ chạy cho skill kickoff-docs', () => {
    expect(STORY_CHECK_SKILLS).toEqual(['kickoff-docs']);
  });
});
