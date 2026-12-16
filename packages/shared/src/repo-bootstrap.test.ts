import { describe, expect, it } from 'vitest';
import { AGENT_ROLES, GATE_CODES, PHASE_CODES } from './lifecycle.js';
import {
  codeownersFile,
  GITHUB_LOGIN_RE,
  PROJECT_LABELS,
  projectRepoName,
  REQUIRED_CHECK,
} from './repo-bootstrap.js';

describe('projectRepoName (GH-03): tên repo từ code dự án', () => {
  it('viết thường code', () => {
    expect(projectRepoName('SHOP-ABC')).toBe('shop-abc');
    expect(projectRepoName('A1')).toBe('a1');
  });

  it('code sai định dạng → lỗi (không sinh tên repo lạ)', () => {
    for (const bad of ['', 'shop', '-AB', 'AB/CD', 'AB..', 'A'.repeat(33)]) {
      expect(() => projectRepoName(bad)).toThrow();
    }
  });
});

describe('PROJECT_LABELS (GH-03): labels chuẩn của repo dự án', () => {
  const names = PROJECT_LABELS.map((l) => l.name);

  it('đủ phase, gate, vai trò agent, agent, blocking; không trùng', () => {
    for (const p of PHASE_CODES) expect(names).toContain(`phase/${p}`);
    for (const g of GATE_CODES) expect(names).toContain(`gate/${g}`);
    for (const r of AGENT_ROLES) expect(names).toContain(`role/${r}`);
    expect(names).toContain('agent');
    expect(names).toContain('blocking');
    expect(new Set(names).size).toBe(names.length);
  });

  it('màu là hex 6 ký tự không có #, mô tả ≤ 100 ký tự (giới hạn GitHub)', () => {
    for (const l of PROJECT_LABELS) {
      expect(l.color).toMatch(/^[0-9a-f]{6}$/);
      expect(l.description.length).toBeLessThanOrEqual(100);
      expect(l.name.length).toBeLessThanOrEqual(50);
    }
  });
});

describe('codeownersFile (GH-03)', () => {
  it('mọi file thuộc PM', () => {
    expect(codeownersFile('mannguyen')).toBe(
      '# Sinh bởi Agentic PM (GH-03). PM duyệt mọi thay đổi.\n* @mannguyen\n',
    );
  });

  it('login không hợp lệ → lỗi', () => {
    for (const bad of ['', '-abc', 'abc-', 'a b', '@abc', 'a'.repeat(40), 'org/team']) {
      expect(GITHUB_LOGIN_RE.test(bad)).toBe(false);
      expect(() => codeownersFile(bad)).toThrow();
    }
  });
});

describe('REQUIRED_CHECK', () => {
  it('trùng tên job CI của repo template', () => {
    expect(REQUIRED_CHECK).toBe('ci');
  });
});
