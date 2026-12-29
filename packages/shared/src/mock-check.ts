/**
 * SKL-06: kiểm mock UI của skill ui-design.
 * DoD: mock phủ 100% story @must/@should, có ảnh chụp từng màn hình. Runner chụp ảnh (desktop,
 * mobile) và gửi kết quả kèm POST /runs/:id/complete; API ghi vào PR, audit và tự tick mục G3
 * "mock_covers_stories". Hàm thuần.
 */
import { z } from 'zod';
import type { DiagramResult } from './design-check.js';
import { STORIES_DIR, type Moscow } from './story-check.js';

export const MOCKUPS_DIR = 'design/mockups';
export const UI_DOCS_DIR = 'docs/02-design/ui';
export const MOCK_CHECK_SKILLS: readonly string[] = ['ui-design'];

export const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const;
export type ViewportName = (typeof VIEWPORTS)[number]['name'];

const META_RE = /<meta\b[^>]*>/gi;
const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? '') : null;
};

/** Path story chuẩn hoá về `docs/01-kickoff/stories/...feature`. */
function normalizeStory(raw: string): string | null {
  let p = raw.trim().replace(/^\.\//, '');
  if (!p.endsWith('.feature')) return null;
  if (p.startsWith(`${STORIES_DIR}/`)) return p;
  if (p.startsWith('stories/')) p = p.slice('stories/'.length);
  return `${STORIES_DIR}/${p}`;
}

/** Story mà một màn hình mock khai bằng `<meta name="story" content="a.feature, b.feature">`. */
export function storyRefs(html: string): string[] {
  const out: string[] = [];
  for (const tag of html.match(META_RE) ?? []) {
    if (attr(tag, 'name')?.toLowerCase() !== 'story') continue;
    for (const part of (attr(tag, 'content') ?? '').split(',')) {
      const s = normalizeStory(part);
      if (s && !out.includes(s)) out.push(s);
    }
  }
  return out;
}

/** `design/mockups/don-hang/chi-tiet.html` → `design/mockups/screenshots/don-hang/chi-tiet-mobile.png`. */
export function screenshotPath(screen: string, viewport: ViewportName): string {
  const rel = screen.startsWith(`${MOCKUPS_DIR}/`) ? screen.slice(MOCKUPS_DIR.length + 1) : screen;
  return `${MOCKUPS_DIR}/screenshots/${rel.replace(/\.html?$/i, '')}-${viewport}.png`;
}

export interface ShotResult {
  viewport: ViewportName;
  ok: boolean;
  error?: string;
}
export interface ScreenResult {
  path: string;
  stories: string[];
  shots: ShotResult[];
}
export interface MockInput {
  stories: ReadonlyArray<{ path: string; moscow: Moscow | null }>;
  screens: readonly ScreenResult[];
  diagrams: readonly DiagramResult[];
}

const LIMIT = 200;
const n = z.number().int().min(0).max(100_000);
const note = z.object({ path: z.string().max(300), message: z.string().max(500) }).strict();

export const mockCheckSchema = z
  .object({
    screens: n,
    shots: n,
    shotsOk: n,
    storiesRequired: n,
    storiesCovered: n,
    diagrams: n,
    rendered: n,
    uncovered: z.array(z.string().max(300)).max(LIMIT),
    problems: z.array(note).max(LIMIT),
    warnings: z.array(note).max(LIMIT),
  })
  .strict()
  .refine((v) => v.shotsOk <= v.shots, { message: 'shotsOk lớn hơn shots' })
  .refine((v) => v.storiesCovered <= v.storiesRequired, {
    message: 'storiesCovered lớn hơn storiesRequired',
  })
  .refine((v) => v.rendered <= v.diagrams, { message: 'rendered lớn hơn diagrams' });
export type MockCheck = z.infer<typeof mockCheckSchema>;

const firstLine = (s: string) => (s.split('\n')[0] ?? '').trim().slice(0, 300);
const required = (m: Moscow | null) => m === null || m === 'must' || m === 'should';

export function summarizeMock(input: MockInput): MockCheck {
  const problems: MockCheck['problems'] = [];
  const warnings: MockCheck['warnings'] = [];
  const known = new Set(input.stories.map((s) => s.path));
  const covered = new Set(input.screens.flatMap((s) => s.stories));

  if (input.screens.length === 0)
    problems.push({
      path: MOCKUPS_DIR,
      message: 'chưa có màn hình mock nào (design/mockups/*.html)',
    });
  const req = input.stories.filter((s) => required(s.moscow));
  if (req.length === 0)
    problems.push({
      path: STORIES_DIR,
      message: 'không thấy story @must/@should nào để đối chiếu',
    });
  const uncovered = req.filter((s) => !covered.has(s.path)).map((s) => s.path);
  for (const p of uncovered) problems.push({ path: p, message: 'story chưa có màn hình mock nào' });

  for (const s of input.screens) {
    if (s.stories.length === 0)
      warnings.push({ path: s.path, message: 'màn hình chưa khai <meta name="story">' });
    for (const st of s.stories)
      if (!known.has(st)) warnings.push({ path: s.path, message: `story không tồn tại: ${st}` });
    for (const shot of s.shots)
      if (!shot.ok)
        problems.push({
          path: s.path,
          message: `không chụp được ảnh ${shot.viewport}: ${firstLine(shot.error ?? 'lỗi không rõ')}`,
        });
  }
  for (const d of input.diagrams)
    if (d.error !== null)
      problems.push({
        path: d.block.path,
        message: `sơ đồ ở dòng ${d.block.line} không render được: ${firstLine(d.error)}`,
      });

  const shots = input.screens.flatMap((s) => s.shots);
  return {
    screens: input.screens.length,
    shots: shots.length,
    shotsOk: shots.filter((s) => s.ok).length,
    storiesRequired: req.length,
    storiesCovered: req.length - uncovered.length,
    diagrams: input.diagrams.length,
    rendered: input.diagrams.filter((d) => d.error === null).length,
    uncovered: uncovered.slice(0, LIMIT),
    problems: problems.slice(0, LIMIT),
    warnings: warnings.slice(0, LIMIT),
  };
}

/** Mục G3 "Mock UI phủ toàn bộ story": phủ đủ story bắt buộc và mọi màn hình chụp được. */
export function mockCoversStories(c: MockCheck): boolean {
  return (
    c.screens > 0 &&
    c.storiesRequired > 0 &&
    c.storiesCovered === c.storiesRequired &&
    c.shotsOk === c.shots
  );
}

/** DoD đầy đủ: phủ story, ảnh chụp đủ, sơ đồ sitemap/user flow render được. */
export function mockPassed(c: MockCheck): boolean {
  return mockCoversStories(c) && c.rendered === c.diagrams;
}

/** Số liệu cho gate G3 (GateMetrics). Ảnh lỗi tính như story chưa phủ để mục không được tick. */
export function mockMetrics(c: MockCheck): {
  mockStoriesRequired: number;
  mockStoriesUncovered: number;
} {
  const uncovered = c.storiesRequired - c.storiesCovered;
  return {
    mockStoriesRequired: c.screens > 0 ? c.storiesRequired : 0,
    mockStoriesUncovered: c.shotsOk === c.shots ? uncovered : Math.max(uncovered, 1),
  };
}

const mark = (ok: boolean) => (ok ? '✅' : '❌');

export function mockCheckMarkdown(c: MockCheck): string[] {
  const coverOk = c.storiesRequired > 0 && c.storiesCovered === c.storiesRequired;
  const lines = [
    '## Kiểm mock UI',
    '',
    `- ${mark(coverOk)} ${c.storiesCovered}/${c.storiesRequired} story @must/@should có màn hình mock`,
    `- ${mark(c.screens > 0 && c.shotsOk === c.shots)} ${c.screens} màn hình, chụp được ${c.shotsOk}/${c.shots} ảnh (${VIEWPORTS.map((v) => v.name).join(', ')})`,
    `- ${mark(c.rendered === c.diagrams)} ${c.rendered}/${c.diagrams} sơ đồ Mermaid (sitemap, user flow) render được`,
    '',
  ];
  if (!mockCoversStories(c)) lines.push('Mục G3 "Mock UI phủ toàn bộ story" chưa được tick.', '');
  if (c.problems.length) lines.push(...c.problems.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  if (c.warnings.length)
    lines.push('Cảnh báo:', ...c.warnings.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  return lines;
}
