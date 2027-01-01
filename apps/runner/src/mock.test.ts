import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_SCREENS,
  checkMock,
  createCapturer,
  createTailwindBuilder,
  defaultMockTools,
  serveDir,
  type MockTools,
  type ShotJob,
} from './mock.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p = 'apm-mock-') => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};
const put = (root: string, rel: string, body: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), body);
};
const bin = (body: string) => {
  const d = tmp('apm-bin-');
  const f = join(d, 'fake');
  writeFileSync(f, `#!/bin/bash\n${body}\n`);
  chmodSync(f, 0o755);
  return f;
};

/** Chromium có sẵn: bản Playwright trong sandbox dev, google-chrome trên runner CI. */
const CHROME = [
  process.env.CHROMIUM_PATH,
  '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
].find((p): p is string => !!p && existsSync(p));

/** Tailwind CLI cài global trong sandbox dev (image runner dùng TAILWIND_NODE_PATH). */
const TW_BIN = '/opt/node22/bin/tailwindcss';
const TW_NODE_PATH = '/opt/node22/lib/node_modules/@tailwindcss/cli/node_modules';

const get = (url: string) =>
  new Promise<{ status: number; type: string | undefined; body: string }>((resolve, reject) => {
    request(url, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => (body += c.toString()));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'], body }),
      );
    })
      .on('error', reject)
      .end();
  });
const send = (url: string, method: string) =>
  new Promise<number>((resolve, reject) => {
    request(url, { method }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    })
      .on('error', reject)
      .end();
  });

describe('serveDir: chỉ phục vụ file trong thư mục mock', () => {
  it('trả file với content-type, chặn path ra ngoài, symlink ra ngoài, thư mục, method khác', async () => {
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'secret.txt'), 'BÍ MẬT');
    put(root, 'a b/trang.html', '<h1>Xin chào</h1>');
    put(root, 'assets/app.css', 'h1{}');
    put(root, 'data.bin', 'x');
    symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
    const s = await serveDir(root);
    try {
      const html = await get(`${s.origin}/a%20b/trang.html`);
      expect(html).toMatchObject({ status: 200, body: '<h1>Xin chào</h1>' });
      expect(html.type).toContain('text/html');
      expect((await get(`${s.origin}/assets/app.css`)).type).toContain('text/css');
      expect((await get(`${s.origin}/data.bin`)).type).toBe('application/octet-stream');
      expect((await get(`${s.origin}/link.txt`)).status).toBe(404);
      expect((await get(`${s.origin}/..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
      expect((await get(`${s.origin}/assets`)).status).toBe(404);
      expect((await get(`${s.origin}/khong-co.html`)).status).toBe(404);
      expect(await send(`${s.origin}/a%20b/trang.html`, 'HEAD')).toBe(200);
      expect(await send(`${s.origin}/a%20b/trang.html`, 'POST')).toBe(404);
    } finally {
      await s.close();
    }
  });
});

describe('createTailwindBuilder', () => {
  it('không có assets/tailwind.css → bỏ qua (null)', async () => {
    expect(await createTailwindBuilder({ bin: bin('exit 1') })(tmp())).toBeNull();
  });

  it('gọi CLI trong thư mục mock với -i/-o, trả lỗi stderr hoặc lỗi chạy', async () => {
    const root = tmp();
    put(root, 'assets/tailwind.css', '@import "tailwindcss";');
    const log = join(root, 'args.txt');
    const ok = bin(`pwd > "${log}"; echo "$@" >> "${log}"`);
    expect(await createTailwindBuilder({ bin: ok })(root)).toBeNull();
    expect(readFileSync(log, 'utf8')).toContain(
      '-i assets/tailwind.css -o assets/app.css --minify',
    );
    expect(
      await createTailwindBuilder({ bin: bin('echo "CssSyntaxError" >&2; exit 1') })(root),
    ).toBe('CssSyntaxError');
    expect(
      await createTailwindBuilder({ bin: join(root, 'khong-co'), timeoutMs: 5000 })(root),
    ).toMatch(/^không chạy được tailwindcss:/);
  });

  it('chặn CSS chạy được JS (@plugin, @config) hoặc @import ngoài tailwindcss', async () => {
    const root = tmp();
    const ran = join(root, 'ran.txt');
    const b = createTailwindBuilder({ bin: bin(`touch "${ran}"`) });
    for (const css of [
      '@import "tailwindcss";\n@plugin "./x.js";',
      "@config './tailwind.config.js';",
      '@import "./khac.css";',
      '@import url(https://cdn.example.com/x.css);',
    ]) {
      put(root, 'assets/tailwind.css', css);
      expect(await b(root)).toMatch(/^không cho phép /);
    }
    expect(existsSync(ran)).toBe(false);
    put(
      root,
      'assets/tailwind.css',
      '/* không @plugin, @config, @import "x.css" */\n@import "tailwindcss";\n' +
        "@import 'tailwindcss/utilities' layer(u);",
    );
    expect(await b(root)).toBeNull();
    expect(existsSync(ran)).toBe(true);
  });

  it('Tailwind chạy với môi trường sạch (không lộ biến của runner), lỗi bỏ màu + banner', async () => {
    const root = tmp();
    put(root, 'assets/tailwind.css', '@import "tailwindcss";');
    const log = join(root, 'env.txt');
    process.env.APM_TEST_SECRET = 'bi-mat';
    try {
      await createTailwindBuilder({ bin: bin(`env > "${log}"`), nodePath: '/x/node_modules' })(
        root,
      );
      const env = readFileSync(log, 'utf8');
      expect(env).not.toContain('bi-mat');
      expect(env).toContain('NODE_PATH=/x/node_modules');
    } finally {
      delete process.env.APM_TEST_SECRET;
    }
    const noisy = bin(
      "printf '\\033[31m≈ tailwindcss v4\\033[0m\\n\\nError:\\n│ Error: Can'\"'\"'t resolve x\\n└\\n' >&2; exit 1",
    );
    expect(await createTailwindBuilder({ bin: noisy })(root)).toBe("Error: Error: Can't resolve x");
  });

  it.skipIf(!existsSync(TW_BIN))(
    'tailwindcss thật: sinh assets/app.css chứa class dùng trong mock',
    async () => {
      const root = tmp();
      put(root, 'assets/tailwind.css', '@import "tailwindcss";\n@theme { --color-brand: #0a7; }');
      put(root, 'trang.html', '<div class="bg-brand p-4">x</div>');
      expect(await createTailwindBuilder({ nodePath: TW_NODE_PATH })(root)).toBeNull();
      const css = readFileSync(join(root, 'assets/app.css'), 'utf8');
      expect(css).toContain('.bg-brand');
    },
  );
});

describe.skipIf(!CHROME)('createCapturer: Chromium thật', () => {
  it('chụp desktop + mobile, chặn request ra ngoài và file://, báo lỗi trang không có', async () => {
    const root = tmp();
    const out = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'secret.txt'), 'BÍ MẬT');
    put(
      root,
      'don-hang/chi tiet.html',
      `<!doctype html><link rel="stylesheet" href="https://cdn.example.com/x.css">
       <body style="height:9000px"><h1>Đơn hàng</h1>
       <img src="file://${join(outside, 'secret.txt')}"><script>fetch('https://example.com')</script></body>`,
    );
    const jobs: ShotJob[] = [
      { page: 'don-hang/chi tiet.html', viewport: 'desktop', out: join(out, 'd/a-desktop.png') },
      { page: 'don-hang/chi tiet.html', viewport: 'mobile', out: join(out, 'a-mobile.png') },
      { page: 'khong-co.html', viewport: 'desktop', out: join(out, 'x.png') },
    ];
    const res = await createCapturer({ executablePath: CHROME ?? '', timeoutMs: 15_000 })(
      root,
      jobs,
    );
    expect(res[0]).toBeNull();
    expect(res[1]).toBeNull();
    expect(res[2]).toBe('HTTP 404');
    const png = readFileSync(join(out, 'd/a-desktop.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    // Chiều cao bị giới hạn 6000px (PNG IHDR: rộng ở byte 16, cao ở byte 20).
    expect(png.readUInt32BE(16)).toBe(1440);
    expect(png.readUInt32BE(20)).toBe(6000);
    expect(readFileSync(join(out, 'a-mobile.png')).readUInt32BE(16)).toBe(390);
  }, 60_000);

  it('mock không gọi được server khác (fetch, img, iframe, link): request bị chặn trước khi đi', async () => {
    const hits: string[] = [];
    const { createServer } = await import('node:http');
    const spy = createServer((req, res) => {
      hits.push(req.url ?? '');
      res.end('ok');
    });
    await new Promise<void>((r) => spy.listen(0, '127.0.0.1', r));
    const port = (spy.address() as { port: number }).port;
    const other = `http://127.0.0.1:${port}`;
    const root = tmp();
    put(
      root,
      'a.html',
      `<link rel="stylesheet" href="${other}/css"><img src="${other}/img">
       <iframe src="${other}/frame"></iframe><iframe src="file:///etc/hostname"></iframe>
       <script>fetch('${other}/fetch').catch(()=>{})</script>`,
    );
    try {
      const res = await createCapturer({ executablePath: CHROME ?? '' })(root, [
        { page: 'a.html', viewport: 'desktop', out: join(tmp(), 'a.png') },
      ]);
      expect(res).toEqual([null]);
      expect(hits).toEqual([]);
    } finally {
      await new Promise((r) => spy.close(r));
    }
  }, 60_000);

  it('không có job → không mở trình duyệt', async () => {
    expect(await createCapturer({ executablePath: '/khong-co' })(tmp(), [])).toEqual([]);
  });

  it('timeout trang chậm → lỗi', async () => {
    const root = tmp();
    put(root, 'cham.html', '<script>while(true){}</script>');
    const res = await createCapturer({ executablePath: CHROME ?? '', timeoutMs: 1500 })(root, [
      { page: 'cham.html', viewport: 'desktop', out: join(tmp(), 'c.png') },
    ]);
    expect(res[0]).toMatch(/Timeout|timeout/);
  }, 60_000);
});

const S = 'docs/01-kickoff/stories';
const story = (moscow: string, name: string) =>
  `@${moscow}\nFeature: ${name}\n  Scenario: s\n    Given a\n    When b\n    Then c\n`;

describe('checkMock', () => {
  const fakeTools = (over: Partial<MockTools> = {}) => {
    const calls: { css: string[]; jobs: ShotJob[]; codes: string[] } = {
      css: [],
      jobs: [],
      codes: [],
    };
    const tools: MockTools = {
      buildCss: async (root) => {
        calls.css.push(root);
        return null;
      },
      capture: async (_root, jobs) => {
        calls.jobs.push(...jobs);
        return jobs.map((j) =>
          j.page === 'loi.html' && j.viewport === 'mobile' ? 'Timeout' : null,
        );
      },
      render: async (code) => {
        calls.codes.push(code);
        if (code.includes('lỗi')) return 'Parse error';
        if (code.includes('ném')) throw new Error('mmdc chết');
        return null;
      },
      ...over,
    };
    return { tools, calls };
  };

  it('đọc story, build CSS, chụp mọi màn (trừ index, assets, screenshots), render sơ đồ UI', async () => {
    const dir = tmp();
    put(dir, `${S}/a.feature`, story('must', 'A'));
    put(dir, `${S}/b/b.feature`, story('should', 'B'));
    put(dir, `${S}/c.feature`, story('could', 'C'));
    put(dir, 'design/mockups/index.html', '<a href="a.html">A</a>');
    put(dir, 'design/mockups/a.html', '<meta name="story" content="stories/a.feature">');
    put(dir, 'design/mockups/b/b.html', '<meta name="story" content="b/b.feature">');
    put(dir, 'design/mockups/loi.html', '<p>không meta</p>');
    put(dir, 'design/mockups/assets/x.html', 'bỏ qua');
    put(dir, 'design/mockups/screenshots/cu/xoa-desktop.png', 'ảnh cũ');
    put(dir, 'docs/02-design/ui/sitemap.md', '# S\n```mermaid\nflowchart TD\n  A-->B\n```\n');
    put(dir, 'docs/02-design/ui/flows.mmd', 'flowchart LR\n  lỗi');
    put(dir, 'docs/02-design/ui/ghi-chu.txt', 'bỏ qua');
    const { tools, calls } = fakeTools();
    const c = await checkMock(dir, tools);
    expect(calls.css).toEqual([join(dir, 'design/mockups')]);
    expect(calls.jobs.map((j) => `${j.page}:${j.viewport}`)).toEqual([
      'a.html:desktop',
      'a.html:mobile',
      'b/b.html:desktop',
      'b/b.html:mobile',
      'loi.html:desktop',
      'loi.html:mobile',
    ]);
    expect(calls.jobs[2]?.out).toBe(join(dir, 'design/mockups/screenshots/b/b-desktop.png'));
    expect(existsSync(join(dir, 'design/mockups/screenshots/cu'))).toBe(false);
    expect(calls.codes).toHaveLength(2);
    expect(c).toMatchObject({
      screens: 3,
      shots: 6,
      shotsOk: 5,
      storiesRequired: 2,
      storiesCovered: 2,
      diagrams: 2,
      rendered: 1,
      uncovered: [],
    });
    expect(c.problems.map((p) => p.message)).toEqual([
      'không chụp được ảnh mobile: Timeout',
      'sơ đồ ở dòng 1 không render được: Parse error',
    ]);
    expect(c.warnings).toEqual([
      { path: 'design/mockups/loi.html', message: 'màn hình chưa khai <meta name="story">' },
    ]);
  });

  it('chưa có thư mục mock: không build CSS, báo chưa có màn hình; render ném lỗi → lỗi sơ đồ', async () => {
    const dir = tmp();
    put(dir, `${S}/a.feature`, story('must', 'A'));
    put(dir, 'docs/02-design/ui/flows.md', '```mermaid\nném\n```');
    const { tools, calls } = fakeTools();
    const c = await checkMock(dir, tools);
    expect(calls.css).toEqual([]);
    expect(c.screens).toBe(0);
    expect(c.uncovered).toEqual([`${S}/a.feature`]);
    expect(c.problems.map((p) => p.message)).toContain(
      'sơ đồ ở dòng 1 không render được: mmdc chết',
    );
  });

  it('CSS lỗi, quá nhiều màn → cảnh báo, chỉ chụp MAX_SCREENS màn đầu', async () => {
    const dir = tmp();
    put(dir, `${S}/a.feature`, story('must', 'A'));
    for (let i = 0; i < MAX_SCREENS + 2; i++)
      put(
        dir,
        `design/mockups/m${String(i).padStart(3, '0')}.html`,
        '<meta name="story" content="a.feature">',
      );
    const { tools, calls } = fakeTools({ buildCss: async () => 'CssSyntaxError: x\nchi tiết' });
    const c = await checkMock(dir, tools);
    expect(c.screens).toBe(MAX_SCREENS);
    expect(calls.jobs).toHaveLength(MAX_SCREENS * 2);
    expect(c.warnings.slice(0, 2)).toEqual([
      {
        path: 'design/mockups/assets/tailwind.css',
        message: 'build CSS Tailwind lỗi: CssSyntaxError: x',
      },
      {
        path: 'design/mockups',
        message: `${MAX_SCREENS + 2} màn hình, chỉ chụp ${MAX_SCREENS} màn đầu`,
      },
    ]);
  });
});

describe('defaultMockTools', () => {
  it('đủ 3 công cụ', () => {
    const t = defaultMockTools();
    expect(typeof t.buildCss).toBe('function');
    expect(typeof t.capture).toBe('function');
    expect(typeof t.render).toBe('function');
  });
});

describe.skipIf(!CHROME || !existsSync(TW_BIN))(
  'checkMock với công cụ thật (Tailwind + Chromium)',
  () => {
    it('mock có class Tailwind → CSS build, ảnh chụp đủ', async () => {
      const dir = tmp();
      put(dir, `${S}/a.feature`, story('must', 'A'));
      put(dir, 'design/mockups/assets/tailwind.css', '@import "tailwindcss";');
      put(
        dir,
        'design/mockups/a.html',
        '<meta name="story" content="a.feature"><link rel="stylesheet" href="assets/app.css"><h1 class="text-3xl font-bold">A</h1>',
      );
      const c = await checkMock(dir, {
        ...defaultMockTools(),
        buildCss: createTailwindBuilder({ nodePath: TW_NODE_PATH }),
        capture: createCapturer({ executablePath: CHROME ?? '' }),
        render: async () => null,
      });
      expect(c).toMatchObject({ screens: 1, shotsOk: 2, storiesCovered: 1 });
      expect(existsSync(join(dir, 'design/mockups/assets/app.css'))).toBe(true);
      expect(existsSync(join(dir, 'design/mockups/screenshots/a-mobile.png'))).toBe(true);
    }, 60_000);
  },
);
