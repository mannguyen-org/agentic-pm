// GH-03: chưa cài đặt (test đỏ).
import type { FetchLike, OrgTokenProvider, RepoTokenProvider } from './token.js';

export class RepoConflictError extends Error {}

export interface RepoBootstrapResult {
  repoUrl: string;
  created: boolean;
  defaultBranch: string;
  warnings: string[];
}

export interface RepoBootstrapInput {
  name: string;
  description: string;
  codeowners: string | null;
  labels: ReadonlyArray<{ name: string; color: string; description: string }>;
  requiredCheck: string;
}

export interface RepoBootstrapper {
  bootstrap(input: RepoBootstrapInput): Promise<RepoBootstrapResult>;
}

export function createRepoBootstrapper(_o: {
  tokens: RepoTokenProvider & OrgTokenProvider;
  owner: string;
  templateRepo: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}): RepoBootstrapper {
  return { bootstrap: () => Promise.reject(new Error('chưa cài đặt')) };
}
