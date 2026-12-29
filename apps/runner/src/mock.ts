import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, sep } from 'node:path';
import {
  MOCKUPS_DIR,
  STORIES_DIR,
  UI_DOCS_DIR,
  VIEWPORTS,
  checkFeature,
  extractMermaid,
  screenshotPath,
  storyRefs,
  summarizeMock,
  type DiagramResult,
  type MockCheck,
  type ScreenResult,
  type ViewportName,
} from '@agentic-pm/shared';
import { createMmdcRenderer, MMDC_PUPPETEER_CONFIG } from './design.js';

/**
 * SKL-06: sau run ui-design, runner build CSS Tailwind cho mock, chụp mọi màn hình
 * `design/mockups/**\/*.html` (desktop, mobile), đối chiếu `<meta name="story">` với story và
 * render sơ đồ Mermaid trong `docs/02-design/ui/`. Ảnh nằm trong repo để PR và Console xem.
 */
export interface ShotJob {
  /** Đường dẫn trang, tương đối với thư mục mock (vd. `don-hang/chi-tiet.html`). */
  page: string;
  viewport: ViewportName;
  /** File PNG tuyệt đối. */
  out: string;
}
export interface MockTools {
  /** null = build được (hoặc không có `assets/tailwind.css`), ngược lại là lỗi. */
  buildCss(root: string): Promise<string | null>;
  /** Mỗi job một phần tử: null = chụp được, ngược lại là lỗi. */
  capture(root: string, jobs: readonly ShotJob[]): Promise<Array<string | null>>;
  render(code: string): Promise<string | null>;
}

export const TAILWIND_INPUT = 'assets/tailwind.css';
export const TAILWIND_OUTPUT = 'assets/app.css';
/** Giới hạn để run không kéo dài vô hạn với mock quá nhiều màn. */
export const MAX_SCREENS = 80;
const MAX_SHOT_HEIGHT = 6000;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * CSS do agent viết chạy được JS qua `@plugin` / `@config` (Tailwind nạp file JS), và `@import`
 * kéo được file khác vào. Chỉ cho `@import "tailwindcss"` (và `tailwindcss/...`).
 */
export function tailwindPolicyError(css: string): string | null {
  // Comment CSS không được Tailwind thực thi; bỏ trước khi kiểm để không bắt nhầm chữ trong đó.
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/@(plugin|config)\b/i.test(css))
    return 'không cho phép @plugin / @config trong CSS mock (chạy JS)';
  for (const m of css.matchAll(/@import\s+([^;]*)/gi)) {
    if (!/^(["'])tailwindcss(\/[\w./-]+)?\1/.test((m[1] ?? '').trim()))
      return `không cho phép @import ngoài tailwindcss: ${(m[1] ?? '').trim().slice(0, 100)}`;
  }
  return null;
}

/** Bỏ mã màu, banner "≈ tailwindcss vX", khung │┌└ trong stderr của Tailwind CLI. */
function tailwindError(stderr: string): string {
  return stderr
    .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')
    .split('\n')
    .map((l) => l.replace(/^[\s│┌└]+/, '').trim())
    .filter((l) => l && !l.startsWith('≈'))
    .join(' ');
}

export function createTailwindBuilder(o: {
  bin?: string;
  /** Thư mục node_modules có gói `tailwindcss` (CLI cài global không tự resolve được). */
  nodePath?: string | undefined;
  timeoutMs?: number;
}): (root: string) => Promise<string | null> {
  return async (root) => {
    const input = join(root, TAILWIND_INPUT);
    if (!existsSync(input)) return null;
    const denied = tailwindPolicyError(await readFile(input, 'utf8'));
    if (denied) return denied;
    const home = await mkdtemp(join(tmpdir(), 'apm-css-'));
    const args = ['-i', TAILWIND_INPUT, '-o', TAILWIND_OUTPUT, '--minify'];
    try {
      return await new Promise((resolve) => {
        execFile(
          o.bin ?? 'tailwindcss',
          args,
          {
            cwd: root,
            timeout: o.timeoutMs ?? 120_000,
            // Không truyền biến môi trường của runner (token, secret).
            env: {
              PATH: process.env.PATH ?? '/usr/bin:/bin',
              HOME: home,
              ...(o.nodePath ? { NODE_PATH: o.nodePath } : {}),
            },
          },
          (err, _stdout, stderr) => {
            if (!err) return resolve(null);
            resolve(
              tailwindError(String(stderr)) || `không chạy được tailwindcss: ${errText(err)}`,
            );
          },
        );
      });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/**
 * HTTP tĩnh chỉ phục vụ file thường nằm trong `root` (kể cả sau khi theo symlink), chỉ trên
 * 127.0.0.1. Mock do agent viết không đọc được file ngoài thư mục mock.
 */
export async function serveDir(root: string): Promise<{ origin: string; close(): Promise<void> }> {
  const base = await realpath(root);
  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new Error('method');
        const url = new URL(req.url ?? '/', 'http://x');
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const file = await realpath(join(base, rel));
        if (!file.startsWith(base + sep) || !(await stat(file)).isFile()) throw new Error('ngoài');
        const body = await readFile(file);
        res.writeHead(200, {
          'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
        });
        res.end(req.method === 'HEAD' ? undefined : body);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không tìm thấy');
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Chromium hệ thống trong image runner. */
export const RUNNER_CHROMIUM = '/usr/bin/chromium-browser';

export function createCapturer(o: {
  executablePath: string;
  timeoutMs?: number;
}): MockTools['capture'] {
  return async (root, jobs) => {
    if (jobs.length === 0) return [];
    const { chromium } = await import('playwright-core');
    const server = await serveDir(root);
    const home = await mkdtemp(join(tmpdir(), 'apm-shot-'));
    // Không truyền biến môi trường của runner (token, secret) cho Chromium.
    const browser = await chromium.launch({
      executablePath: o.executablePath,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TMPDIR: home },
    });
    try {
      const out: Array<string | null> = [];
      for (const vp of VIEWPORTS) {
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          serviceWorkers: 'block',
          acceptDownloads: false,
        });
        // Chỉ cho request tới server mock; mọi URL khác (mạng ngoài, file://) bị chặn.
        await ctx.route('**/*', (route) =>
          route.request().url().startsWith(`${server.origin}/`) ? route.continue() : route.abort(),
        );
        const page = await ctx.newPage();
        for (const [i, job] of jobs.entries()) {
          if (job.viewport !== vp.name) continue;
          try {
            const url = `${server.origin}/${job.page.split('/').map(encodeURIComponent).join('/')}`;
            const res = await page.goto(url, { waitUntil: 'load', timeout: o.timeoutMs ?? 15_000 });
            if (!res?.ok()) throw new Error(`HTTP ${res?.status() ?? 'không phản hồi'}`);
            const height = Number(await page.evaluate('document.documentElement.scrollHeight'));
            await mkdir(dirname(job.out), { recursive: true });
            await page.screenshot({
              path: job.out,
              fullPage: true,
              clip: { x: 0, y: 0, width: vp.width, height: Math.min(height, MAX_SHOT_HEIGHT) },
            });
            out[i] = null;
          } catch (e) {
            out[i] = errText(e);
          }
        }
        await ctx.close();
      }
      return jobs.map((_, i) => out[i] ?? null);
    } finally {
      await browser.close();
      await server.close();
      await rm(home, { recursive: true, force: true });
    }
  };
}

export function defaultMockTools(): MockTools {
  return {
    buildCss: createTailwindBuilder({ nodePath: process.env.TAILWIND_NODE_PATH }),
    capture: createCapturer({ executablePath: process.env.CHROMIUM_PATH ?? RUNNER_CHROMIUM }),
    render: createMmdcRenderer({ puppeteerConfig: MMDC_PUPPETEER_CONFIG }),
  };
}

const posix = (p: string) => p.split('\\').join('/');
const list = async (root: string): Promise<string[]> =>
  (await readdir(root, { recursive: true }).catch((): string[] => [])).map(posix).sort();

export async function checkMock(dir: string, tools: MockTools): Promise<MockCheck> {
  const stories = await Promise.all(
    (await list(join(dir, STORIES_DIR)))
      .filter((n) => n.endsWith('.feature'))
      .map(async (n) => {
        const path = `${STORIES_DIR}/${n}`;
        const text = await readFile(join(dir, STORIES_DIR, n), 'utf8');
        return { path, moscow: checkFeature(path, text).moscow };
      }),
  );

  const root = join(dir, MOCKUPS_DIR);
  const extra: MockCheck['warnings'] = [];
  const cssError = existsSync(root) ? await tools.buildCss(root) : null;
  if (cssError !== null) {
    extra.push({
      path: `${MOCKUPS_DIR}/${TAILWIND_INPUT}`,
      message: `build CSS Tailwind lỗi: ${(cssError.split('\n')[0] ?? '').slice(0, 300)}`,
    });
  }

  const pages = (await list(root)).filter(
    (n) =>
      /\.html?$/i.test(n) &&
      n !== 'index.html' &&
      !n.startsWith('assets/') &&
      !n.startsWith('screenshots/'),
  );
  if (pages.length > MAX_SCREENS) {
    extra.push({
      path: MOCKUPS_DIR,
      message: `${pages.length} màn hình, chỉ chụp ${MAX_SCREENS} màn đầu`,
    });
  }
  const screensIn = pages.slice(0, MAX_SCREENS);
  // Ảnh cũ của màn đã xoá không được ở lại repo.
  await rm(join(root, 'screenshots'), { recursive: true, force: true });
  const jobs: ShotJob[] = screensIn.flatMap((page) =>
    VIEWPORTS.map((v) => ({
      page,
      viewport: v.name,
      out: join(dir, screenshotPath(`${MOCKUPS_DIR}/${page}`, v.name)),
    })),
  );
  const shotErrors = await tools.capture(root, jobs);
  const screens: ScreenResult[] = await Promise.all(
    screensIn.map(async (page) => ({
      path: `${MOCKUPS_DIR}/${page}`,
      stories: storyRefs(await readFile(join(root, page), 'utf8')),
      shots: VIEWPORTS.map((v) => {
        const err = shotErrors[jobs.findIndex((j) => j.page === page && j.viewport === v.name)];
        return err ? { viewport: v.name, ok: false, error: err } : { viewport: v.name, ok: true };
      }),
    })),
  );

  const diagrams: DiagramResult[] = [];
  for (const n of (await list(join(dir, UI_DOCS_DIR))).filter((x) => /\.(md|mmd)$/.test(x))) {
    const path = `${UI_DOCS_DIR}/${n}`;
    for (const block of extractMermaid(path, await readFile(join(dir, UI_DOCS_DIR, n), 'utf8'))) {
      const error = await tools.render(block.code).catch((e: unknown) => errText(e));
      diagrams.push({ block, error });
    }
  }

  const check = summarizeMock({ stories, screens, diagrams });
  return { ...check, warnings: [...extra, ...check.warnings].slice(0, 200) };
}
