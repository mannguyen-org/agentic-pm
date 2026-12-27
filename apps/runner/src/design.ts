import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DESIGN_DIR,
  OPENAPI_PATH,
  extractMermaid,
  summarizeDesign,
  type DesignCheck,
  type DiagramResult,
  type OpenApiIssue,
} from '@agentic-pm/shared';

/**
 * SKL-05: kiểm docs/02-design sau run system-design: render mọi sơ đồ Mermaid bằng mmdc
 * (Chromium trong image runner) và lint openapi.yaml bằng Spectral.
 */
export interface DesignTools {
  /** null = render được, ngược lại là thông báo lỗi. */
  render(code: string): Promise<string | null>;
  lint(text: string, path: string): Promise<OpenApiIssue[]>;
}

/** Cấu hình puppeteer cho mmdc trong image runner (Chromium hệ thống, không sandbox). */
export const MMDC_PUPPETEER_CONFIG = '/opt/mmdc/puppeteer.json';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createMmdcRenderer(o: {
  bin?: string;
  puppeteerConfig?: string;
  timeoutMs?: number;
}): (code: string) => Promise<string | null> {
  const bin = o.bin ?? 'mmdc';
  return async (code) => {
    const dir = await mkdtemp(join(tmpdir(), 'apm-mmdc-'));
    try {
      const input = join(dir, 'in.mmd');
      await writeFile(input, code);
      const args = ['-q', '-i', input, '-o', join(dir, 'out.svg')];
      if (o.puppeteerConfig && existsSync(o.puppeteerConfig)) args.push('-p', o.puppeteerConfig);
      return await new Promise<string | null>((resolve) => {
        execFile(bin, args, { timeout: o.timeoutMs ?? 60_000 }, (err, _stdout, stderr) => {
          if (!err) return resolve(null);
          const msg = String(stderr).trim();
          resolve(msg || `không chạy được mmdc: ${errText(err)}`);
        });
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

// Spectral chỉ phát hành CommonJS.
const require = createRequire(import.meta.url);

interface SpectralDiagnostic {
  code: string | number;
  message: string;
  severity: number;
  range: { start: { line: number } };
}
interface SpectralInstance {
  setRuleset(r: unknown): void;
  run(doc: unknown): Promise<SpectralDiagnostic[]>;
}
interface SpectralCore {
  Spectral: new () => SpectralInstance;
  Document: new (text: string, parser: unknown, source: string) => unknown;
}
const OPERATIONS = '[get,put,post,delete,patch,options,head,trace]';

let spectral: SpectralInstance | null = null;
function getSpectral(): SpectralInstance {
  if (spectral) return spectral;
  const core = require('@stoplight/spectral-core') as SpectralCore;
  const { oas } = require('@stoplight/spectral-rulesets') as { oas: unknown };
  const s = new core.Spectral();
  s.setRuleset({
    extends: [[oas, 'recommended']],
    rules: {
      'operation-operationId': 'error',
      'apm-operation-4xx': {
        description: 'Mỗi operation khai báo ít nhất một response lỗi 4xx',
        message: 'Operation chưa khai báo response 4xx',
        severity: 'error',
        given: `$.paths[*]${OPERATIONS}.responses`,
        then: {
          function: (responses: unknown) =>
            responses &&
            typeof responses === 'object' &&
            Object.keys(responses).some((k) => /^4(\d\d|XX)$/i.test(k))
              ? []
              : [{ message: 'Operation chưa khai báo response 4xx' }],
        },
      },
      'apm-schema-type': {
        description: 'Schema trong components có type (hoặc $ref, allOf/oneOf/anyOf, enum, const)',
        message: 'Schema "{{property}}" chưa có type',
        severity: 'error',
        given: '$.components.schemas[*]',
        then: {
          function: (schema: unknown) => {
            if (!schema || typeof schema !== 'object') return [];
            const keys = ['type', '$ref', 'allOf', 'oneOf', 'anyOf', 'enum', 'const'];
            return keys.some((k) => k in schema) ? [] : [{ message: 'Schema chưa có type' }];
          },
        },
      },
    },
  });
  spectral = s;
  return s;
}

export async function lintOpenApi(text: string, path: string): Promise<OpenApiIssue[]> {
  const core = require('@stoplight/spectral-core') as SpectralCore;
  const parsers = require('@stoplight/spectral-parsers') as { Yaml: unknown };
  const results = await getSpectral().run(new core.Document(text, parsers.Yaml, path));
  return results
    .filter((r) => r.severity <= 1)
    .map((r) => ({
      // Spectral chỉ cảnh báo khi file không phải OpenAPI, khi đó không rule nào chạy: tính là lỗi.
      severity: r.severity === 0 || r.code === 'unrecognized-format' ? 'error' : 'warning',
      line: r.range.start.line + 1,
      code: String(r.code),
      message: r.message,
    }));
}

export function defaultDesignTools(): DesignTools {
  return {
    render: createMmdcRenderer({ puppeteerConfig: MMDC_PUPPETEER_CONFIG }),
    lint: lintOpenApi,
  };
}

export async function checkDesign(dir: string, tools: DesignTools): Promise<DesignCheck> {
  const root = join(dir, DESIGN_DIR);
  const names = await readdir(root, { recursive: true }).catch((): string[] => []);
  const files = names.filter((n) => n.endsWith('.md') || n.endsWith('.mmd')).sort();
  const diagrams: DiagramResult[] = [];
  for (const n of files) {
    const rel = `${DESIGN_DIR}/${n.split('\\').join('/')}`;
    for (const block of extractMermaid(rel, await readFile(join(root, n), 'utf8'))) {
      // Tuần tự: mỗi lần render mở một Chromium, chạy song song dễ vượt RAM của runner.
      const error = await tools.render(block.code).catch((e: unknown) => errText(e));
      diagrams.push({ block, error });
    }
  }
  const text = await readFile(join(dir, OPENAPI_PATH), 'utf8').catch(() => null);
  const issues = text === null ? [] : await tools.lint(text, OPENAPI_PATH);
  return summarizeDesign({
    diagrams,
    openapi: { path: OPENAPI_PATH, found: text !== null, issues },
  });
}
