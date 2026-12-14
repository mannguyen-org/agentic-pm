import { describe, expect, it } from 'vitest';
import { AGENT_ROLES, GATE_CODES, PHASE_CODES, TASK_STATES } from '@agentic-pm/shared';
import {
  AgentRole,
  GateCode,
  PhaseCode,
  ServiceRole,
  TaskStatus,
} from '../generated/prisma/enums.js';
import { SERVICE_ROLES } from '../auth/policy.js';
import { assertSafeResetUrl } from './reset.js';

describe('enum Prisma khớp hằng số dùng chung (packages/shared)', () => {
  it('TaskStatus = TASK_STATES (9 trạng thái, d4_state.mmd)', () => {
    expect(Object.values(TaskStatus)).toEqual([...TASK_STATES]);
  });

  it('PhaseCode, GateCode, AgentRole khớp lifecycle', () => {
    expect(Object.values(PhaseCode)).toEqual([...PHASE_CODES]);
    expect(Object.values(GateCode)).toEqual([...GATE_CODES]);
    expect(Object.values(AgentRole)).toEqual([...AGENT_ROLES]);
  });

  it('ServiceRole = SERVICE_ROLES (API-02)', () => {
    expect(Object.values(ServiceRole)).toEqual([...SERVICE_ROLES]);
  });
});

describe('assertSafeResetUrl: chỉ cho reset DB local hoặc DB test', () => {
  it.each([
    'postgresql://postgres@localhost:5432/agentic_pm',
    'postgresql://u:p@127.0.0.1:5432/x',
    'postgresql://u:p@db.internal:5432/agentic_pm_test',
  ])('cho phép %s', (url) => {
    expect(() => assertSafeResetUrl(url)).not.toThrow();
  });

  it.each([
    'postgresql://u:p@abcdefghijklmnopqrstuvwx:5432/postgres',
    'postgresql://u:p@db.example.com:5432/agentic_pm',
    'không phải url',
    '',
  ])('từ chối %s', (url) => {
    expect(() => assertSafeResetUrl(url)).toThrow(/reset/);
  });

  it('không in mật khẩu trong thông báo lỗi', () => {
    expect(() => assertSafeResetUrl('postgresql://u:secret123@prod:5432/db')).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret123') }),
    );
  });
});
