import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkFeature, STORIES_DIR, type StoryCheck, summarizeStories } from '@agentic-pm/shared';

/** SKL-03: đọc mọi `docs/01-kickoff/stories/**\/*.feature` trong workspace và kiểm AC Gherkin. */
export async function checkStories(dir: string): Promise<StoryCheck> {
  const root = join(dir, STORIES_DIR);
  // Agent chưa viết story nào → thư mục chưa có: coi như 0 story.
  const names = await readdir(root, { recursive: true }).catch((): string[] => []);
  const files = names.filter((n) => n.endsWith('.feature')).sort();
  const checks = await Promise.all(
    files.map(async (n) => {
      const rel = `${STORIES_DIR}/${n.split('\\').join('/')}`;
      return checkFeature(rel, await readFile(join(root, n), 'utf8'));
    }),
  );
  return summarizeStories(checks);
}
