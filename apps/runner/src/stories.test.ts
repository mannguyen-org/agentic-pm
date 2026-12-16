import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkStories } from './stories.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const ws = () => {
  const d = mkdtempSync(join(tmpdir(), 'apm-stories-'));
  dirs.push(d);
  return d;
};

describe('checkStories (SKL-03)', () => {
  it('chưa có thư mục stories → 0 story, báo chưa có file', async () => {
    const s = await checkStories(ws());
    expect(s).toMatchObject({ total: 0, withAc: 0 });
    expect(s.problems[0]?.message).toBe('chưa có file .feature nào');
  });

  it('đọc đệ quy, chỉ file .feature, đường dẫn tương đối repo, sắp xếp ổn định', async () => {
    const d = ws();
    const root = join(d, 'docs/01-kickoff/stories');
    mkdirSync(join(root, 'b'), { recursive: true });
    const ok = '@must\nFeature: A\n  Scenario: s\n    Given a\n    When b\n    Then c\n';
    writeFileSync(join(root, 'b', 'z.feature'), ok);
    writeFileSync(join(root, 'a.feature'), ok);
    writeFileSync(join(root, 'README.md'), '# không phải story');
    const s = await checkStories(d);
    expect(s).toEqual({ total: 2, withAc: 2, problems: [], warnings: [] });
  });
});
