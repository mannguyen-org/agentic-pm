/** DI token của RepoTokenProvider (GitHub App). */
export const REPO_TOKENS = Symbol('REPO_TOKENS');

/** DI token của PullRequests (RUN-04); null khi chưa cấu hình GitHub App. */
export const PULL_REQUESTS = Symbol('PULL_REQUESTS');
