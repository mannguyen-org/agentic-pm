import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  parseSkillManifest,
  SKILL_NAME_RE,
  SKILLS_DIR,
  skillEvalSchema,
  skillPinSchema,
} from './skill.js';

const md = (fm: string, body = '# Mục tiêu\nLàm việc.\n') => `---\n${fm}\n---\n${body}`;

describe('parseSkillManifest (SKL-01): frontmatter của SKILL.md', () => {
  it('đọc name, description, version; bỏ dấu nháy; giữ phần thân', () => {
    const r = parseSkillManifest(
      md('name: req-clarify\ndescription: "Làm rõ yêu cầu: hỏi gì, thiếu gì"\nversion: 1.2.0'),
    );
    expect(r).toEqual({
      ok: true,
      manifest: {
        name: 'req-clarify',
        description: 'Làm rõ yêu cầu: hỏi gì, thiếu gì',
        version: '1.2.0',
      },
      body: '# Mục tiêu\nLàm việc.\n',
    });
  });

  it('chấp nhận CRLF, khoá lạ bị bỏ qua', () => {
    const r = parseSkillManifest(
      '---\r\nname: a-b\r\ndescription: x\r\nversion: 0.1.0\r\nowner: pm\r\n---\r\nThân',
    );
    expect(r.ok && r.manifest).toEqual({ name: 'a-b', description: 'x', version: '0.1.0' });
  });

  it('thiếu frontmatter, thiếu khoá, semver sai, tên sai → lỗi rõ ràng', () => {
    expect(parseSkillManifest('# không có frontmatter')).toEqual({
      ok: false,
      error: 'SKILL.md thiếu frontmatter (--- ... ---)',
    });
    const bad = (fm: string) => {
      const r = parseSkillManifest(md(fm));
      return r.ok ? '' : r.error;
    };
    expect(bad('name: a-b\ndescription: x')).toMatch(/version/);
    expect(bad('name: a-b\nversion: 1.0.0')).toMatch(/description/);
    expect(bad('name: a-b\ndescription: x\nversion: 1.0')).toMatch(/version/);
    expect(bad('name: A_B\ndescription: x\nversion: 1.0.0')).toMatch(/name/);
    expect(bad('description: x\nversion: 1.0.0')).toMatch(/name/);
  });

  it('expectName: tên trong frontmatter phải trùng thư mục', () => {
    const r = parseSkillManifest(md('name: other\ndescription: x\nversion: 1.0.0'), 'req-clarify');
    expect(r).toEqual({
      ok: false,
      error: 'name trong frontmatter (other) khác tên thư mục (req-clarify)',
    });
  });
});

describe('semver, tên skill', () => {
  it('compareSemver: so major/minor/patch, pre-release nhỏ hơn bản chính', () => {
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
    expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.0.0', '2.0.0')).toBe(-1);
    expect(compareSemver('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareSemver('1.0.0-rc.1', '1.0.0-rc.2')).toBe(-1);
    expect(() => compareSemver('1.0', '1.0.0')).toThrow(/semver/);
  });

  it('SKILL_NAME_RE: chữ thường, số, gạch ngang; _ đầu cho skill mẫu', () => {
    for (const ok of ['req-clarify', 'kickoff-docs', '_example', 'a1']) {
      expect(SKILL_NAME_RE.test(ok)).toBe(true);
    }
    for (const bad of ['', 'A', 'a_b', '../x', '-a', 'a'.repeat(65)]) {
      expect(SKILL_NAME_RE.test(bad)).toBe(false);
    }
    expect(SKILLS_DIR).toBe('skills');
  });
});

describe('skillPinSchema, skillEvalSchema', () => {
  it('pin: name, version, sha 40 hex', () => {
    const pin = { name: 'req-clarify', version: '1.0.0', sha: 'a'.repeat(40) };
    expect(skillPinSchema.parse(pin)).toEqual(pin);
    expect(() => skillPinSchema.parse({ ...pin, sha: 'abc' })).toThrow();
    expect(() => skillPinSchema.parse({ ...pin, extra: 1 })).toThrow();
  });

  it('eval: input mẫu + tiêu chí chấm (trọng số 1–5), ngưỡng đạt', () => {
    const ev = {
      id: 'note-app',
      description: 'Yêu cầu ứng dụng ghi chú',
      input: { task: 'Phân tích yêu cầu', files: { 'docs/requirements/brief.md': '# Brief' } },
      criteria: [
        { id: 'matrix', text: 'Có completeness matrix', weight: 3 },
        { id: 'questions', text: 'Có ít nhất 3 câu hỏi', weight: 1 },
      ],
      passScore: 0.7,
    };
    expect(skillEvalSchema.parse(ev)).toEqual(ev);
    expect(() => skillEvalSchema.parse({ ...ev, criteria: [] })).toThrow();
    expect(() =>
      skillEvalSchema.parse({ ...ev, criteria: [{ id: 'x', text: 'y', weight: 9 }] }),
    ).toThrow();
    expect(() => skillEvalSchema.parse({ ...ev, passScore: 2 })).toThrow();
    expect(() =>
      skillEvalSchema.parse({ ...ev, input: { task: 't', files: { '../x': 'a' } } }),
    ).toThrow();
  });
});
