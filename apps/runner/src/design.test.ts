import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkDesign,
  createMmdcRenderer,
  defaultDesignTools,
  lintOpenApi,
  type DesignTools,
} from './design.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const ws = () => {
  const d = mkdtempSync(join(tmpdir(), 'apm-design-'));
  dirs.push(d);
  return d;
};

const GOOD_API = `openapi: 3.1.0
info:
  title: Shop API
  version: 1.0.0
  description: API đặt hàng
  contact: { name: Team }
servers:
  - url: https://api.example.com
tags:
  - name: orders
    description: Đơn hàng
paths:
  /orders:
    get:
      operationId: listOrders
      summary: Danh sách đơn
      description: Trả danh sách đơn hàng
      tags: [orders]
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        '401':
          description: Chưa đăng nhập
components:
  schemas:
    Order:
      type: object
      properties:
        id: { type: string }
`;

describe('lintOpenApi (SKL-05): Spectral spectral:oas + rule bổ sung', () => {
  it('file chuẩn: 0 error', async () => {
    const issues = await lintOpenApi(GOOD_API, 'openapi.yaml');
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('thiếu operationId, thiếu response 4xx, schema không có type → error kèm dòng', async () => {
    const bad = GOOD_API.replace('      operationId: listOrders\n', '')
      .replace("        '401':\n          description: Chưa đăng nhập\n", '')
      .replace('      type: object\n', '');
    const errors = (await lintOpenApi(bad, 'openapi.yaml')).filter((i) => i.severity === 'error');
    expect(errors.map((e) => e.code).sort()).toEqual([
      'apm-operation-4xx',
      'apm-schema-type',
      'operation-operationId',
    ]);
    expect(errors.find((e) => e.code === 'operation-operationId')?.line).toBe(14);
  });

  it('không phải tài liệu OpenAPI (thiếu khoá openapi) → error, không lọt thành warning', async () => {
    const issues = await lintOpenApi(GOOD_API.replace('openapi: 3.1.0\n', ''), 'openapi.yaml');
    expect(issues).toContainEqual(
      expect.objectContaining({ severity: 'error', code: 'unrecognized-format' }),
    );
  });

  it('schema không phải object (giá trị lạ) → không báo apm-schema-type', async () => {
    const odd = GOOD_API.replace('    Order:\n', '    Flag: true\n    Order:\n');
    const codes = (await lintOpenApi(odd, 'openapi.yaml')).map((i) => i.code);
    expect(codes).not.toContain('apm-schema-type');
  });

  it('YAML hỏng → error', async () => {
    const issues = await lintOpenApi('openapi: 3.1.0\ninfo: [\n', 'openapi.yaml');
    expect(issues.some((i) => i.severity === 'error')).toBe(true);
  });
});

const fakeTools = (bad: readonly string[] = []): DesignTools & { rendered: string[] } => {
  const rendered: string[] = [];
  return {
    rendered,
    render: async (code) => {
      rendered.push(code);
      return bad.some((b) => code.includes(b)) ? `Parse error on line 1:\n${code}` : null;
    },
    lint: async () => [],
  };
};

describe('checkDesign (SKL-05)', () => {
  it('chưa có docs/02-design → 0 sơ đồ, thiếu openapi.yaml', async () => {
    const c = await checkDesign(ws(), fakeTools());
    expect(c).toMatchObject({ diagrams: 0, rendered: 0, openapi: { found: false } });
  });

  it('đọc đệ quy .md và .mmd, đường dẫn tương đối, sắp xếp ổn định; lỗi render có file + dòng', async () => {
    const d = ws();
    const root = join(d, 'docs/02-design');
    mkdirSync(join(root, 'c4'), { recursive: true });
    writeFileSync(join(root, 'c4', 'l1.md'), '# L1\n\n```mermaid\nflowchart LR\n  A-->B\n```\n');
    writeFileSync(join(root, 'erd.mmd'), 'erDiagram\n  BAD\n');
    writeFileSync(join(root, 'notes.txt'), '```mermaid\nflowchart LR\n```\n');
    writeFileSync(join(root, 'openapi.yaml'), GOOD_API);
    const tools = fakeTools(['BAD']);
    const c = await checkDesign(d, tools);
    expect(tools.rendered).toEqual(['flowchart LR\n  A-->B', 'erDiagram\n  BAD']);
    expect(c).toMatchObject({
      diagrams: 2,
      rendered: 1,
      openapi: { path: 'docs/02-design/openapi.yaml', found: true, errors: 0 },
    });
    expect(c.problems).toEqual([
      {
        path: 'docs/02-design/erd.mmd',
        message: 'sơ đồ ở dòng 1 không render được: Parse error on line 1:',
      },
    ]);
  });

  it('renderer ném lỗi → coi là sơ đồ lỗi, không làm hỏng cả lần kiểm', async () => {
    const d = ws();
    mkdirSync(join(d, 'docs/02-design'), { recursive: true });
    writeFileSync(join(d, 'docs/02-design/a.md'), '```mermaid\nflowchart LR\n  A-->B\n```\n');
    const c = await checkDesign(d, {
      render: async () => {
        throw new Error('spawn mmdc ENOENT');
      },
      lint: async () => [],
    });
    expect(c.rendered).toBe(0);
    expect(c.problems[0]?.message).toContain('spawn mmdc ENOENT');
    const c2 = await checkDesign(d, {
      render: () => Promise.reject('chuỗi lỗi'),
      lint: async () => [],
    });
    expect(c2.problems[0]?.message).toContain('chuỗi lỗi');
  });
});

describe('createMmdcRenderer (SKL-05): gọi mmdc cho từng sơ đồ', () => {
  const fakeBin = (d: string) => {
    const bin = join(d, 'mmdc');
    // mmdc giả: in nội dung file -i ra stderr và thoát 1 nếu có chữ BAD, ngược lại ghi file -o.
    writeFileSync(
      bin,
      `#!/usr/bin/env bash
while [ $# -gt 0 ]; do case "$1" in -i) in="$2"; shift;; -o) out="$2"; shift;; -p) echo "cfg=$2" >&2; shift;; esac; shift; done
if grep -q BAD "$in"; then echo "Error: Parse error on line 2:" >&2; exit 1; fi
echo '<svg/>' > "$out"
`,
    );
    chmodSync(bin, 0o755);
    return bin;
  };

  it('render được → null; lỗi → stderr', async () => {
    const d = ws();
    const render = createMmdcRenderer({ bin: fakeBin(d), timeoutMs: 10_000 });
    expect(await render('flowchart LR\n  A-->B')).toBeNull();
    expect(await render('flowchart LR\n  BAD')).toContain('Parse error on line 2:');
  });

  it('có file cấu hình puppeteer → truyền -p', async () => {
    const d = ws();
    const cfg = join(d, 'pp.json');
    writeFileSync(cfg, '{}');
    const render = createMmdcRenderer({ bin: fakeBin(d), puppeteerConfig: cfg, timeoutMs: 10_000 });
    expect(await render('flowchart LR\n  BAD')).toContain(`cfg=${cfg}`);
  });

  it('không có mmdc → báo lỗi rõ', async () => {
    const render = createMmdcRenderer({ bin: join(ws(), 'khong-co') });
    expect(await render('flowchart LR')).toMatch(/ENOENT|không chạy được mmdc/);
  });
});

describe('defaultDesignTools (SKL-05)', () => {
  it('lint là Spectral, render là mmdc', async () => {
    const t = defaultDesignTools();
    expect(t.lint).toBe(lintOpenApi);
    expect(typeof t.render).toBe('function');
  });
});
