// SKL-02: chưa cài đặt (test đỏ).
import { z } from 'zod';
export const ORIGINAL_DIR = '';
export const QA_FILE = '';
export const runInputsSchema = z.object({});
export function requirementLocalNames(_f: Array<{ id: string; filename: string }>) {
  return new Map<string, string>();
}
export function renderQaMarkdown(_q: unknown[]): string {
  return '';
}
