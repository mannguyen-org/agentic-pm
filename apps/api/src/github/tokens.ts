/** DI token của RepoTokenProvider (GitHub App). */
export const REPO_TOKENS = Symbol('REPO_TOKENS');

/** DI token của PullRequests (RUN-04); null khi chưa cấu hình GitHub App. */
export const PULL_REQUESTS = Symbol('PULL_REQUESTS');

/** DI token của SkillsSource (SKL-01); null khi chưa cấu hình SKILLS_REPO hoặc GitHub App. */
export const SKILLS_SOURCE = Symbol('SKILLS_SOURCE');

/** DI token của RepoBootstrapper (GH-03); null khi chưa cấu hình GITHUB_TEMPLATE_REPO hoặc GitHub App. */
export const REPO_BOOTSTRAPPER = Symbol('REPO_BOOTSTRAPPER');
