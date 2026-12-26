import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_ENV_KEYS } from './config.js';

/** DOC-01: mọi biến môi trường API đọc phải có trong bảng "Biến môi trường" của README. */
const readme = readFileSync(resolve(__dirname, '../../../../README.md'), 'utf8');
const section = readme.split('\n## ').find((s) => s.startsWith('Biến môi trường')) ?? '';

describe('DOC-01 · README liệt kê biến môi trường của API', () => {
  it('có mục "Biến môi trường"', () => {
    expect(section).not.toBe('');
  });

  it.each(API_ENV_KEYS)('%s', (key) => {
    expect(section).toContain(`\`${key}\``);
  });
});
