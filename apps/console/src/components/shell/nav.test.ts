import { describe, expect, it } from 'vitest';
import { isActive, NAV, PHONE_TABS } from './nav';

describe('nav', () => {
  it('Dashboard chỉ sáng ở đúng /', () => {
    expect(isActive('/', '/')).toBe(true);
    expect(isActive('/projects', '/')).toBe(false);
  });
  it('mục con vẫn sáng mục cha, không nhầm tiền tố', () => {
    expect(isActive('/projects/crm-acme', '/projects')).toBe(true);
    expect(isActive('/projectsx', '/projects')).toBe(false);
  });
  it('tab bar phone chỉ chứa mục có trong NAV', () => {
    const hrefs = NAV.map((n) => n.href);
    expect(PHONE_TABS.every((t) => hrefs.includes(t))).toBe(true);
  });
});
