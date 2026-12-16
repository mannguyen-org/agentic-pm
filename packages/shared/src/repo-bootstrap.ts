// GH-03: chưa cài đặt (test đỏ).
export const REQUIRED_CHECK = '';
export const GITHUB_LOGIN_RE = /$^/;
export const PROJECT_LABELS: ReadonlyArray<{ name: string; color: string; description: string }> =
  [];
export function projectRepoName(code: string): string {
  return code;
}
export function codeownersFile(login: string): string {
  return login;
}
