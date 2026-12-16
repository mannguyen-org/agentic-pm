/**
 * SKL-03: kiểm user story Gherkin (docs/01-kickoff/stories/*.feature).
 * DoD: 100% story có acceptance criteria Given/When/Then. Runner chạy sau mỗi run kickoff-docs,
 * API dùng kết quả để tự tick mục G2 "stories_gherkin" và ghi vào PR. Hàm thuần.
 */
import { z } from 'zod';

export const STORIES_DIR = 'docs/01-kickoff/stories';
/** Skill có đầu ra là story cần kiểm. */
export const STORY_CHECK_SKILLS: readonly string[] = ['kickoff-docs'];
export const MOSCOW = ['must', 'should', 'could', 'wont'] as const;
export type Moscow = (typeof MOSCOW)[number];

const MOSCOW_WARNING = 'thiếu tag MoSCoW (@must / @should / @could / @wont)';

export interface ScenarioCheck {
  name: string;
  line: number;
  given: boolean;
  when: boolean;
  then: boolean;
}

export interface FeatureCheck {
  path: string;
  feature: string | null;
  moscow: Moscow | null;
  scenarios: ScenarioCheck[];
  /** Đủ AC: có Feature, ≥ 1 Scenario, mọi Scenario có Given/When/Then. */
  ok: boolean;
  problems: string[];
  /** Không làm trượt AC (vd. thiếu tag MoSCoW). */
  warnings: string[];
}

type Kw = 'given' | 'when' | 'then';
const STEP_RE = /^(Given|When|Then|And|But|\*)\s/;
const SCENARIO_RE = /^(Scenario Outline|Scenario Template|Scenario|Example):\s*(.*)$/;

const moscowOf = (tags: readonly string[]): Moscow | null => {
  for (const t of tags) {
    const m = MOSCOW.find((x) => t.toLowerCase() === `@${x}`);
    if (m) return m;
  }
  return null;
};

export function checkFeature(path: string, text: string): FeatureCheck {
  let feature: string | null = null;
  let featureTags: string[] = [];
  let pending: string[] = [];
  let inDoc = false;
  let inBackground = false;
  const bg = { given: false, when: false, then: false };
  let last: Kw | null = null;
  const scenarios: Array<ScenarioCheck & { tags: string[] }> = [];

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('"""') || line.startsWith('```')) {
      inDoc = !inDoc;
      return;
    }
    if (inDoc || line === '' || line.startsWith('#') || line.startsWith('|')) return;
    if (line.startsWith('@')) {
      pending.push(...line.split(/\s+/).filter((t) => t.startsWith('@')));
      return;
    }
    if (line.startsWith('Feature:')) {
      feature = line.slice('Feature:'.length).trim();
      featureTags = pending;
      pending = [];
      return;
    }
    if (line.startsWith('Background:')) {
      inBackground = true;
      last = null;
      return;
    }
    const sc = SCENARIO_RE.exec(line);
    if (sc) {
      scenarios.push({
        name: sc[2]?.trim() ?? '',
        line: i + 1,
        given: false,
        when: false,
        then: false,
        tags: pending,
      });
      pending = [];
      inBackground = false;
      last = null;
      return;
    }
    const step = STEP_RE.exec(line);
    if (step) {
      const word = step[1];
      const kw: Kw | null =
        word === 'Given' ? 'given' : word === 'When' ? 'when' : word === 'Then' ? 'then' : last;
      if (!kw) return;
      last = kw;
      const target = inBackground ? bg : scenarios.at(-1);
      if (target) target[kw] = true;
      return;
    }
    // Rule:, Examples:, mô tả tự do: không ảnh hưởng.
    pending = [];
  });

  const problems: string[] = [];
  if (feature === null) problems.push('thiếu dòng "Feature:"');
  if (scenarios.length === 0) problems.push('chưa có Scenario nào (acceptance criteria)');
  const checked: ScenarioCheck[] = scenarios.map((s) => ({
    name: s.name,
    line: s.line,
    given: s.given || bg.given,
    when: s.when || bg.when,
    then: s.then || bg.then,
  }));
  for (const s of checked) {
    const miss = (['given', 'when', 'then'] as const)
      .filter((k) => !s[k])
      .map((k) => k[0]?.toUpperCase() + k.slice(1));
    if (miss.length)
      problems.push(`Scenario "${s.name}" (dòng ${s.line}) thiếu ${miss.join(', ')}`);
  }

  const scenarioMoscow = scenarios.map((s) => moscowOf(s.tags));
  const everyScenario = scenarioMoscow.every((m) => m !== null)
    ? (scenarioMoscow[0] ?? null)
    : null;
  const moscow = moscowOf(featureTags) ?? everyScenario;
  return {
    path,
    feature,
    moscow,
    scenarios: checked,
    ok: problems.length === 0,
    problems,
    warnings: moscow === null ? [MOSCOW_WARNING] : [],
  };
}

const note = z.object({ path: z.string().max(300), message: z.string().max(500) }).strict();

/** Runner gửi kèm POST /runs/:id/complete. */
export const storyCheckSchema = z
  .object({
    total: z.number().int().min(0).max(10_000),
    withAc: z.number().int().min(0).max(10_000),
    problems: z.array(note).max(200),
    warnings: z.array(note).max(200),
  })
  .strict()
  .refine((v) => v.withAc <= v.total, { message: 'withAc lớn hơn total' });
export type StoryCheck = z.infer<typeof storyCheckSchema>;

const LIMIT = 200;

export function summarizeStories(checks: readonly FeatureCheck[]): StoryCheck {
  const problems = checks.flatMap((c) => c.problems.map((message) => ({ path: c.path, message })));
  const warnings = checks.flatMap((c) => c.warnings.map((message) => ({ path: c.path, message })));
  if (checks.length === 0)
    problems.push({ path: STORIES_DIR, message: 'chưa có file .feature nào' });
  return {
    total: checks.length,
    withAc: checks.filter((c) => c.ok).length,
    problems: problems.slice(0, LIMIT),
    warnings: warnings.slice(0, LIMIT),
  };
}

/** Số liệu cho gate G2 (GateMetrics). */
export function storyMetrics(c: StoryCheck): { storiesTotal: number; storiesWithoutAc: number } {
  return { storiesTotal: c.total, storiesWithoutAc: c.total - c.withAc };
}

export function storyCheckMarkdown(c: StoryCheck): string[] {
  const passed = c.total > 0 && c.withAc === c.total;
  const head = `${passed ? '✅' : '❌'} ${c.withAc}/${c.total} story có acceptance criteria Given/When/Then.`;
  const lines = [
    '## Kiểm story (Gherkin)',
    '',
    passed ? head : `${head} Mục G2 "stories_gherkin" chưa được tick.`,
    '',
  ];
  if (c.problems.length) {
    lines.push(...c.problems.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  }
  if (c.warnings.length) {
    lines.push('Cảnh báo:', ...c.warnings.map((p) => `- \`${p.path}\`: ${p.message}`), '');
  }
  return lines;
}
