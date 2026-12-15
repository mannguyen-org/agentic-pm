import { type DynamicModule, Global, Module } from '@nestjs/common';
import { createRepoTokenProvider, type RepoTokenProvider } from '@agentic-pm/github-app';
import type { AppConfig } from '../config/config.js';
import { RepoAccessController } from './repo-access.controller.js';
import { RepoAccessService } from './repo-access.service.js';
import { REPO_TOKENS } from './tokens.js';

/** GitHub App (GH-02): chỉ API giữ private key, runner xin token qua repo-access (RUN-02, 1a). */
@Global()
@Module({})
export class GithubModule {
  /** override: test truyền bản giả; không có thì dựng từ GITHUB_APP_* nếu đủ, ngược lại null. */
  static forRoot(config: AppConfig, override?: RepoTokenProvider): DynamicModule {
    const app = config.github?.app;
    const value: RepoTokenProvider | null =
      override ??
      (config.github && app
        ? createRepoTokenProvider({
            appId: app.appId,
            privateKeyPem: app.privateKeyPem,
            org: config.github.org,
          })
        : null);
    return {
      module: GithubModule,
      controllers: [RepoAccessController],
      providers: [{ provide: REPO_TOKENS, useValue: value }, RepoAccessService],
      exports: [REPO_TOKENS],
    };
  }
}
