import { describe, expect, it } from 'vitest';
import {
  type MockCheck,
  type MockInput,
  MOCKUPS_DIR,
  mockCheckMarkdown,
  mockCheckSchema,
  mockCoversStories,
  mockMetrics,
  mockPassed,
  screenshotPath,
  storyRefs,
  summarizeMock,
  VIEWPORTS,
} from './mock-check.js';

const S = 'docs/01-kickoff/stories';

describe('storyRefs: <meta name="story"> trong mock HTML', () => {
  it('đọc nhiều meta, nhiều path cách bằng dấu phẩy, thứ tự thuộc tính bất kỳ', () => {
    const html = `<!doctype html><head>
      <meta name="story" content="stories/dat-hang/dat-hang.feature">
      <meta content='docs/01-kickoff/stories/thanh-toan/vnpay.feature, stories/thanh-toan/cod.feature' name='story' />
      <meta name="description" content="stories/khac.feature">
    </head>`;
    expect(storyRefs(html)).toEqual([
      `${S}/dat-hang/dat-hang.feature`,
      `${S}/thanh-toan/vnpay.feature`,
      `${S}/thanh-toan/cod.feature`,
    ]);
  });

  it('chấp nhận path tương đối "dat-hang/x.feature", bỏ ./, khử trùng, bỏ giá trị không phải .feature', () => {
    const html = `<meta name="story" content="./dat-hang/x.feature, dat-hang/x.feature, abc">`;
    expect(storyRefs(html)).toEqual([`${S}/dat-hang/x.feature`]);
  });

  it('không có meta → rỗng', () => {
    expect(storyRefs('<p>Không meta</p>')).toEqual([]);
  });
});

describe('screenshotPath', () => {
  it('ảnh nằm dưới design/mockups/screenshots, giữ thư mục con, đuôi theo khổ', () => {
    expect(screenshotPath(`${MOCKUPS_DIR}/don-hang/chi-tiet.html`, 'mobile')).toBe(
      `${MOCKUPS_DIR}/screenshots/don-hang/chi-tiet-mobile.png`,
    );
    expect(VIEWPORTS.map((v) => v.name)).toEqual(['desktop', 'mobile']);
  });
});

const ok = (path: string, stories: string[]) => ({
  path,
  stories,
  shots: VIEWPORTS.map((v) => ({ viewport: v.name, ok: true as const })),
});

const BASE: MockInput = {
  stories: [
    { path: `${S}/a.feature`, moscow: 'must' },
    { path: `${S}/b.feature`, moscow: 'should' },
    { path: `${S}/c.feature`, moscow: 'could' },
  ],
  screens: [
    ok(`${MOCKUPS_DIR}/a.html`, [`${S}/a.feature`]),
    ok(`${MOCKUPS_DIR}/b.html`, [`${S}/b.feature`, `${S}/c.feature`]),
  ],
  diagrams: [{ block: { path: 'docs/02-design/ui/sitemap.md', line: 3, code: 'x' }, error: null }],
};

describe('summarizeMock', () => {
  it('đủ: mọi story must/should có màn hình, mọi ảnh chụp được, sơ đồ render được', () => {
    const c = summarizeMock(BASE);
    expect(c).toEqual({
      screens: 2,
      shots: 4,
      shotsOk: 4,
      storiesRequired: 2,
      storiesCovered: 2,
      diagrams: 1,
      rendered: 1,
      uncovered: [],
      problems: [],
      warnings: [],
    });
    expect(mockPassed(c)).toBe(true);
    expect(mockCoversStories(c)).toBe(true);
    expect(() => mockCheckSchema.parse(c)).not.toThrow();
  });

  it('story không có tag MoSCoW tính là bắt buộc; story could/wont không bắt buộc', () => {
    const c = summarizeMock({
      ...BASE,
      stories: [...BASE.stories, { path: `${S}/d.feature`, moscow: null }],
    });
    expect(c.storiesRequired).toBe(3);
    expect(c.uncovered).toEqual([`${S}/d.feature`]);
    expect(c.problems).toContainEqual({
      path: `${S}/d.feature`,
      message: 'story chưa có màn hình mock nào',
    });
    expect(mockCoversStories(c)).toBe(false);
  });

  it('ảnh lỗi, sơ đồ lỗi → problem, trượt; độ phủ vẫn đủ nhưng chưa tính là phủ', () => {
    const c = summarizeMock({
      ...BASE,
      screens: [
        BASE.screens[0] ?? ok('x', []),
        {
          path: `${MOCKUPS_DIR}/b.html`,
          stories: [`${S}/b.feature`],
          shots: [
            { viewport: 'desktop', ok: true },
            { viewport: 'mobile', ok: false, error: 'Timeout 15000ms\nchi tiết' },
          ],
        },
      ],
      diagrams: [
        {
          block: { path: 'docs/02-design/ui/flows.md', line: 7, code: 'x' },
          error: 'Parse error on line 2\n...',
        },
      ],
    });
    expect(c.shotsOk).toBe(3);
    expect(c.rendered).toBe(0);
    expect(c.problems).toEqual([
      { path: `${MOCKUPS_DIR}/b.html`, message: 'không chụp được ảnh mobile: Timeout 15000ms' },
      {
        path: 'docs/02-design/ui/flows.md',
        message: 'sơ đồ ở dòng 7 không render được: Parse error on line 2',
      },
    ]);
    expect(mockPassed(c)).toBe(false);
    expect(mockCoversStories(c)).toBe(false);
  });

  it('màn hình không khai story, meta trỏ story không tồn tại → cảnh báo', () => {
    const c = summarizeMock({
      ...BASE,
      screens: [
        ...BASE.screens,
        ok(`${MOCKUPS_DIR}/dang-nhap.html`, []),
        ok(`${MOCKUPS_DIR}/x.html`, [`${S}/khong-co.feature`]),
      ],
    });
    expect(c.warnings).toEqual([
      { path: `${MOCKUPS_DIR}/dang-nhap.html`, message: 'màn hình chưa khai <meta name="story">' },
      { path: `${MOCKUPS_DIR}/x.html`, message: `story không tồn tại: ${S}/khong-co.feature` },
    ]);
    expect(mockPassed(c)).toBe(true);
  });

  it('chưa có màn hình, chưa có story → problem', () => {
    const c = summarizeMock({ stories: [], screens: [], diagrams: [] });
    expect(c.problems).toEqual([
      { path: MOCKUPS_DIR, message: 'chưa có màn hình mock nào (design/mockups/*.html)' },
      { path: S, message: 'không thấy story @must/@should nào để đối chiếu' },
    ]);
    expect(mockPassed(c)).toBe(false);
    expect(mockCoversStories(c)).toBe(false);
  });

  it('cắt tối đa 200 ghi chú, uncovered tối đa 200', () => {
    const stories = Array.from({ length: 250 }, (_, i) => ({
      path: `${S}/s${i}.feature`,
      moscow: 'must' as const,
    }));
    const c = summarizeMock({ stories, screens: [], diagrams: [] });
    expect(c.uncovered).toHaveLength(200);
    expect(c.problems).toHaveLength(200);
    expect(() => mockCheckSchema.parse(c)).not.toThrow();
  });
});

describe('mockCheckSchema', () => {
  it('từ chối số không hợp lệ và trường lạ', () => {
    const c = summarizeMock(BASE);
    expect(() => mockCheckSchema.parse({ ...c, shotsOk: 5 })).toThrow();
    expect(() => mockCheckSchema.parse({ ...c, storiesCovered: 3 })).toThrow();
    expect(() => mockCheckSchema.parse({ ...c, rendered: 2 })).toThrow();
    expect(() => mockCheckSchema.parse({ ...c, extra: 1 })).toThrow();
  });
});

describe('mockMetrics + markdown', () => {
  it('số liệu gate G3', () => {
    const c = summarizeMock(BASE);
    expect(mockMetrics(c)).toEqual({ mockStoriesRequired: 2, mockStoriesUncovered: 0 });
  });

  it('PR: đạt', () => {
    const md = mockCheckMarkdown(summarizeMock(BASE)).join('\n');
    expect(md).toContain('## Kiểm mock UI');
    expect(md).toContain('- ✅ 2/2 story @must/@should có màn hình mock');
    expect(md).toContain('- ✅ 2 màn hình, chụp được 4/4 ảnh (desktop, mobile)');
    expect(md).toContain('- ✅ 1/1 sơ đồ Mermaid (sitemap, user flow) render được');
    expect(md).not.toContain('chưa được tick');
  });

  it('PR: trượt, liệt kê lỗi và cảnh báo', () => {
    const c: MockCheck = {
      ...summarizeMock(BASE),
      storiesCovered: 1,
      uncovered: [`${S}/b.feature`],
      problems: [{ path: `${S}/b.feature`, message: 'story chưa có màn hình mock nào' }],
      warnings: [
        { path: `${MOCKUPS_DIR}/x.html`, message: 'màn hình chưa khai <meta name="story">' },
      ],
    };
    const md = mockCheckMarkdown(c).join('\n');
    expect(md).toContain('- ❌ 1/2 story @must/@should có màn hình mock');
    expect(md).toContain('Mục G3 "Mock UI phủ toàn bộ story" chưa được tick.');
    expect(md).toContain(`- \`${S}/b.feature\`: story chưa có màn hình mock nào`);
    expect(md).toContain('Cảnh báo:');
  });
});
