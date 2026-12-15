#!/usr/bin/env node
/* global process, setTimeout */
// Claude Code giả cho test (không tốn token). Kịch bản lấy từ prompt (stdin): dòng "SCENARIO:<tên>".
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const scenario = /SCENARIO:(\w+)/.exec(prompt)?.[1] ?? 'success';
const args = process.argv.slice(2);

out({ type: 'system', subtype: 'init', model: args[args.indexOf('--model') + 1], tools: ['Read'] });
// Báo nếu tiến trình nhìn thấy secret của runner (không được có).
const leaks = Object.keys(process.env).filter((k) =>
  /RUNNER_TOKEN|GIT_CONFIG|GITHUB|REDIS_URL/.test(k),
);
out({
  type: 'assistant',
  message: {
    id: 'm0',
    content: [
      {
        type: 'text',
        text: `prompt ${prompt.length} ký tự; env-leak: ${leaks.join(',') || 'none'}`,
      },
      {
        type: 'text',
        text: `auth: ${process.env.CLAUDE_CODE_OAUTH_TOKEN ? 'oauth' : process.env.ANTHROPIC_API_KEY ? 'api_key' : 'none'}`,
      },
      {
        type: 'text',
        text: `system: ${args[args.indexOf('--append-system-prompt') + 1]?.slice(0, 40)}`,
      },
    ],
    usage: { input_tokens: 10, output_tokens: 5 },
  },
});

switch (scenario) {
  case 'success': {
    out({
      type: 'assistant',
      message: {
        id: 'm1',
        content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'analysis.md' } }],
        usage: { input_tokens: 20, output_tokens: 30 },
      },
    });
    writeFileSync('analysis.md', '# Phân tích\n');
    execFileSync('git', ['add', 'analysis.md']);
    execFileSync('git', ['commit', '-qm', 'docs: phân tích']);
    // RUN-04: kết quả + artifact cho Orchestrator
    mkdirSync('.agent/artifacts', { recursive: true });
    writeFileSync('.agent/artifacts/risks.md', '# Rủi ro\n');
    writeFileSync(
      '.agent/result.json',
      JSON.stringify({
        summary: 'Đã phân tích',
        open_questions: ['Có cần SSO?'],
        artifacts: [{ path: 'risks.md', type: 'report' }],
      }),
    );
    out({
      type: 'user',
      message: { content: [{ type: 'tool_result', content: 'Đã ghi analysis.md' }] },
    });
    out({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'Xong',
      total_cost_usd: 0.0123,
      num_turns: 2,
    });
    break;
  }
  case 'maxturns':
    out({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 40 });
    break;
  case 'ratelimit':
    out({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'Claude AI usage limit reached|1767225600',
    });
    break;
  case 'crash':
    process.stderr.write('boom: lỗi giả\n');
    process.exit(2);
    break;
  case 'selfkill':
    process.stderr.write('bị hệ thống dừng\n');
    process.kill(process.pid, 'SIGKILL');
    break;
  case 'budget':
    for (let i = 2; i < 1000; i++) {
      out({
        type: 'assistant',
        message: {
          id: `m${i}`,
          content: [{ type: 'text', text: `vòng ${i}` }],
          usage: { input_tokens: 400, output_tokens: 100 },
        },
      });
      await sleep(20);
    }
    break;
  case 'slow':
    out({
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'text', text: 'đang nghĩ lâu' }] },
    });
    await sleep(60_000);
    break;
  case 'stubborn':
    process.on('SIGTERM', () =>
      out({ type: 'assistant', message: { content: [{ type: 'text', text: 'bỏ qua SIGTERM' }] } }),
    );
    out({
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'text', text: 'không chịu dừng' }] },
    });
    await sleep(60_000);
    break;
  default:
    out({ type: 'result', subtype: 'success', is_error: false, result: 'Xong', total_cost_usd: 0 });
}
