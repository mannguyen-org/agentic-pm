import { describe, expect, it } from 'vitest';
import { nextQuestionStatus } from './question-state.js';

describe('nextQuestionStatus: open → sent → answered (WF-01)', () => {
  it.each([
    ['open', 'edit', 'open'],
    ['sent', 'edit', 'sent'],
    ['open', 'send', 'sent'],
    ['open', 'answer', 'answered'],
    ['sent', 'answer', 'answered'],
    ['answered', 'answer', 'answered'],
  ] as const)('%s + %s → %s', (from, action, to) => {
    expect(nextQuestionStatus(from, action)).toBe(to);
  });

  it.each([
    ['answered', 'edit'],
    ['sent', 'send'],
    ['answered', 'send'],
  ] as const)('%s + %s → không hợp lệ (null)', (from, action) => {
    expect(nextQuestionStatus(from, action)).toBeNull();
  });
});
