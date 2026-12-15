import { describe, expect, it } from 'vitest';
import { loadRunnerConfig } from './config.js';

const BASE = {
  API_URL: 'http://pm-api:3001',
  RUNNER_TOKEN: 'apm_svc_x',
  REDIS_URL: 'redis://redis:6379',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-x',
};

describe('loadRunnerConfig', () => {
  it('mặc định: /workspaces, tiền tố apm, concurrency 1, id = hostname', () => {
    expect(loadRunnerConfig({ ...BASE, HOSTNAME: 'runner-1' })).toEqual({
      apiUrl: 'http://pm-api:3001',
      runnerToken: 'apm_svc_x',
      redisUrl: 'redis://redis:6379',
      queuePrefix: 'apm',
      workspacesDir: '/workspaces',
      runnerId: 'runner-1',
      concurrency: 1,
      claude: { bin: 'claude', auth: { kind: 'oauth', value: 'oauth-x' } },
      disk: { warnPct: 80, refusePct: 90 },
      proxy: null,
    });
  });

  it('RUN-05: ngưỡng đĩa, proxy egress', () => {
    const c = loadRunnerConfig({
      ...BASE,
      DISK_WARN_PCT: '70',
      DISK_REFUSE_PCT: '85',
      HTTPS_PROXY: 'http://egress:3128',
    });
    expect(c.disk).toEqual({ warnPct: 70, refusePct: 85 });
    expect(c.proxy).toBe('http://egress:3128');
    expect(loadRunnerConfig({ ...BASE, https_proxy: 'http://p:3128' }).proxy).toBe('http://p:3128');
    expect(() => loadRunnerConfig({ ...BASE, DISK_WARN_PCT: '95' })).toThrow(/DISK_WARN_PCT/);
    expect(() => loadRunnerConfig({ ...BASE, DISK_REFUSE_PCT: '101' })).toThrow(/DISK_REFUSE_PCT/);
    expect(() => loadRunnerConfig({ ...BASE, HTTPS_PROXY: 'socks5://x' })).toThrow(/HTTPS_PROXY/);
  });

  it('2c: xác thực Claude bằng đúng một trong OAuth token (subscription) hoặc API key', () => {
    const noAuth = { ...BASE, CLAUDE_CODE_OAUTH_TOKEN: undefined };
    expect(
      loadRunnerConfig({ ...noAuth, ANTHROPIC_API_KEY: 'sk-1', CLAUDE_BIN: '/opt/claude' }).claude,
    ).toEqual({
      bin: '/opt/claude',
      auth: { kind: 'api_key', value: 'sk-1' },
    });
    expect(() => loadRunnerConfig(noAuth)).toThrow(/CLAUDE_CODE_OAUTH_TOKEN.*ANTHROPIC_API_KEY/);
    expect(() => loadRunnerConfig({ ...BASE, ANTHROPIC_API_KEY: 'sk-1' })).toThrow(/chỉ đặt một/);
    expect(loadRunnerConfig({ ...BASE, ANTHROPIC_API_KEY: '' }).claude.auth.kind).toBe('oauth');
    try {
      loadRunnerConfig({ ...BASE, ANTHROPIC_API_KEY: 'sk-secret-zz' });
    } catch (e) {
      expect(String(e)).not.toContain('sk-secret-zz');
      expect(String(e)).not.toContain('oauth-x');
    }
  });

  it('ghi đè được; RUNNER_ID ưu tiên hơn hostname', () => {
    const c = loadRunnerConfig({
      ...BASE,
      QUEUE_PREFIX: 'apm-staging',
      WORKSPACES_DIR: '/tmp/ws',
      RUNNER_ID: 'r2',
      HOSTNAME: 'h',
      RUNNER_CONCURRENCY: '2',
    });
    expect(c).toMatchObject({
      queuePrefix: 'apm-staging',
      workspacesDir: '/tmp/ws',
      runnerId: 'r2',
      concurrency: 2,
    });
    expect(loadRunnerConfig(BASE).runnerId).toBe('runner');
  });

  it('thiếu hoặc sai biến → lỗi nêu tên biến, không in giá trị', () => {
    expect(() => loadRunnerConfig({ ...BASE, RUNNER_TOKEN: '' })).toThrow(/RUNNER_TOKEN/);
    expect(() => loadRunnerConfig({ ...BASE, API_URL: 'ftp://x' })).toThrow(/API_URL/);
    expect(() => loadRunnerConfig({ ...BASE, REDIS_URL: undefined })).toThrow(/REDIS_URL/);
    expect(() => loadRunnerConfig({ ...BASE, WORKSPACES_DIR: 'relative' })).toThrow(
      /WORKSPACES_DIR/,
    );
    try {
      loadRunnerConfig({ ...BASE, API_URL: 'secret-value-x' });
    } catch (e) {
      expect(String(e)).not.toContain('secret-value-x');
    }
  });
});
