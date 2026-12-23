/**
 * QA-01: GitHub REST giả cho E2E full stack (API trỏ tới qua GITHUB_API_URL). Đủ các lời gọi
 * mà API dùng: token installation, tạo repo từ template (GH-03), mở / cập nhật PR (RUN-04) và
 * file của PR cho màn duyệt (UI-05). Không kiểm JWT hay token. Route lạ → 404 và in ra stderr
 * để E2E thấy ngay API gọi gì mà bản giả chưa có.
 *
 * Biến môi trường: FAKE_GITHUB_PORT (mặc định 4010). GET /_state trả PR đã mở (debug).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

interface Pr {
  number: number;
  owner: string;
  repo: string;
  head: string;
  title: string;
  body: string;
}

const repos = new Map<string, { template: string | null }>();
const prs: Pr[] = [];

/** Patch cố định của PR: màn duyệt hiện tab Diff có nội dung. */
const PR_FILES = [
  {
    filename: 'docs/requirements/phan-tich-yeu-cau.md',
    status: 'added',
    additions: 3,
    deletions: 0,
    patch: '@@ -0,0 +1,3 @@\n+# Phân tích yêu cầu\n+\n+- Khách cần đăng nhập bằng Google không?',
  },
];

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://fake');
  const p = url.pathname;
  const m = req.method ?? 'GET';
  let g: RegExpMatchArray | null;

  if (m === 'GET' && p === '/_state') return send(res, 200, { repos: [...repos.keys()], prs });

  // Token App (token.ts).
  if (m === 'GET' && /^\/orgs\/[^/]+\/installation$/.test(p)) return send(res, 200, { id: 1 });
  if (m === 'POST' && p === '/app/installations/1/access_tokens') {
    const expires = new Date(Date.now() + 3_600_000).toISOString();
    return send(res, 201, { token: 'ghs_fake_e2e', expires_at: expires });
  }

  // GH-03: generate từ template.
  if (m === 'POST' && (g = p.match(/^\/repos\/([^/]+)\/([^/]+)\/generate$/))) {
    const body = await readJson(req);
    repos.set(`${str(body['owner'])}/${str(body['name'])}`, { template: `${g[1]}/${g[2]}` });
    return send(res, 201, { default_branch: 'main' });
  }

  if ((g = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/))) {
    const [, owner = '', repo = '', rest = ''] = g;
    const key = `${owner}/${repo}`;
    const known = repos.get(key);

    if (m === 'GET' && rest === '') {
      // Repo chưa generate → 404 để bootstrap tạo mới.
      if (!known) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, {
        default_branch: 'main',
        template_repository: known?.template ? { full_name: known.template } : null,
      });
    }
    if (m === 'GET' && /^\/branches\/[^/]+$/.test(rest)) return send(res, 200, { name: 'main' });
    if (m === 'POST' && rest === '/labels') return send(res, 201, {});
    if (m === 'PATCH' && rest.startsWith('/labels/')) return send(res, 200, {});
    if (m === 'GET' && rest.startsWith('/contents/'))
      return send(res, 404, { message: 'Not Found' });
    if (m === 'PUT' && rest.startsWith('/contents/')) return send(res, 201, {});
    if (m === 'PUT' && /^\/branches\/[^/]+\/protection$/.test(rest)) return send(res, 200, {});

    // RUN-04: PR của agent.
    if (m === 'GET' && rest === '/pulls') {
      const head = url.searchParams.get('head') ?? '';
      const open = prs.filter(
        (x) => x.owner === owner && x.repo === repo && head.endsWith(`:${x.head}`),
      );
      return send(
        res,
        200,
        open.map((x) => prJson(x)),
      );
    }
    if (m === 'POST' && rest === '/pulls') {
      const body = await readJson(req);
      const pr: Pr = {
        number: prs.length + 1,
        owner,
        repo,
        head: str(body['head']),
        title: str(body['title']),
        body: str(body['body']),
      };
      prs.push(pr);
      return send(res, 201, prJson(pr));
    }
    if (m === 'PATCH' && (g = rest.match(/^\/pulls\/(\d+)$/))) {
      const pr = prs.find((x) => x.number === Number(g?.[1]));
      if (!pr) return send(res, 404, { message: 'Not Found' });
      pr.body = str((await readJson(req))['body']);
      return send(res, 200, prJson(pr));
    }
    if (m === 'GET' && /^\/pulls\/\d+\/files$/.test(rest)) {
      return send(res, 200, url.searchParams.get('page') === '1' ? PR_FILES : []);
    }
    // SKL-01: repo skills trống → task chạy không skill.
    if (m === 'GET' && rest === '/commits') return send(res, 200, []);
  }

  console.error(`[fake-github] chưa hỗ trợ ${m} ${p}${url.search}`);
  send(res, 404, { message: `fake-github: chưa hỗ trợ ${m} ${p}` });
}

function prJson(pr: Pr) {
  return {
    number: pr.number,
    html_url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
  };
}

/* c8 ignore start -- điểm vào tiến trình, chỉ chạy trong E2E */
const port = Number(process.env['FAKE_GITHUB_PORT'] ?? 4010);
createServer((req, res) => {
  route(req, res).catch((e: unknown) => {
    console.error('[fake-github] lỗi', e);
    send(res, 500, { message: 'fake-github lỗi' });
  });
}).listen(port, () => console.log(`[fake-github] nghe cổng ${port}`));
/* c8 ignore stop */
