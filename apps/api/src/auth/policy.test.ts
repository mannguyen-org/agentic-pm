import { describe, expect, it } from 'vitest';
import { authorize, type Principal } from './policy.js';

const pm: Principal = { kind: 'user', id: 'u1', role: 'pm', name: 'pm@example.com' };
const reporter: Principal = { kind: 'service', id: 's1', role: 'reporter', name: 'hermes' };
const runner: Principal = { kind: 'service', id: 's2', role: 'runner', name: 'runner' };

describe('authorize: mặc định chặn, reporter chỉ đọc', () => {
  it('route @Public() ai cũng vào được', () => {
    expect(authorize(null, { isPublic: true }, 'POST')).toBe('ok');
  });

  it('không có principal → unauthenticated', () => {
    expect(authorize(null, {}, 'GET')).toBe('unauthenticated');
  });

  it('route không khai báo roles → chỉ PM', () => {
    expect(authorize(pm, {}, 'POST')).toBe('ok');
    expect(authorize(runner, {}, 'GET')).toBe('forbidden');
  });

  it('role không nằm trong roles → forbidden', () => {
    expect(authorize(runner, { roles: ['pm', 'scheduler'] }, 'POST')).toBe('forbidden');
    expect(authorize(runner, { roles: ['runner'] }, 'POST')).toBe('ok');
  });

  it('reporter gọi POST/PUT/PATCH/DELETE → forbidden kể cả khi route cho phép reporter (DoD)', () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(authorize(reporter, { roles: ['pm', 'reporter'] }, m)).toBe('forbidden');
    }
  });

  it('reporter gọi GET route cho phép reporter → ok', () => {
    expect(authorize(reporter, { roles: ['pm', 'reporter'] }, 'GET')).toBe('ok');
    expect(authorize(reporter, { roles: ['pm', 'reporter'] }, 'HEAD')).toBe('ok');
  });
});
