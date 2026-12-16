// SKL-02: chưa cài đặt (test đỏ).
import type { RunInputs } from '@agentic-pm/shared';
export function syncInputs(_o: {
  dir: string;
  inputs: RunInputs;
  fetch?: (url: string) => Promise<Response>;
}): Promise<{ files: number; questions: number; committed: boolean }> {
  return Promise.reject(new Error('chưa cài đặt'));
}
