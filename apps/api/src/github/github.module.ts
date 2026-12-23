import { type DynamicModule, Global, Module } from '@nestjs/common';
import {
  createPullRequests,
  createRepoBootstrapper,
  createRepoTokenProvider,
  createSkillsSource,
  type PullRequests,
  type RepoBootstrapper,
  type RepoTokenProvider,
  type SkillsSource,
} from '@agentic-pm/github-app';
import type { AppConfig } from '../config/config.js';
import { RepoAccessController } from './repo-access.controller.js';
import { RepoAccessService } from './repo-access.service.js';
import { PULL_REQUESTS, REPO_BOOTSTRAPPER, REPO_TOKENS, SKILLS_SOURCE } from './tokens.js';

/** GitHub App (GH-02): chỉ API giữ private key, runner xin token qua repo-access (RUN-02, 1a). */
@Global()
@Module({})
export class GithubModule {
  /** override: test truyền bản giả; không có thì dựng từ GITHUB_APP_* nếu đủ, ngược lại null. */
  static forRoot(
    config: AppConfig,
    override?: RepoTokenProvider,
    pullsOverride?: PullRequests,
    skillsOverride?: SkillsSource,
    bootstrapOverride?: RepoBootstrapper,
  ): DynamicModule {
    const app = config.github?.app;
    const apiUrl = config.github?.apiUrl ?? undefined;
    const real =
      config.github && app
        ? createRepoTokenProvider({
            appId: app.appId,
            privateKeyPem: app.privateKeyPem,
            org: config.github.org,
            apiUrl,
          })
        : null;
    const value: RepoTokenProvider | null = override ?? real;
    const pulls: PullRequests | null =
      pullsOverride ??
      (config.github && value
        ? createPullRequests({ tokens: value, owner: config.github.org, apiUrl })
        : null);
    const skillsRepo = config.github?.skillsRepo;
    const skills: SkillsSource | null =
      skillsRepo && config.github
        ? (skillsOverride ??
          (value
            ? createSkillsSource({
                tokens: value,
                owner: config.github.org,
                repo: skillsRepo,
                apiUrl,
              })
            : null))
        : null;
    // GH-03: chỉ dựng từ App thật (cần token cấp installation); test truyền bản giả.
    const templateRepo = config.github?.templateRepo;
    const bootstrapper: RepoBootstrapper | null =
      templateRepo && config.github
        ? (bootstrapOverride ??
          (real && !override
            ? createRepoBootstrapper({
                tokens: real,
                owner: config.github.org,
                templateRepo,
                apiUrl,
              })
            : null))
        : null;
    return {
      module: GithubModule,
      controllers: [RepoAccessController],
      providers: [
        { provide: REPO_TOKENS, useValue: value },
        { provide: PULL_REQUESTS, useValue: pulls },
        { provide: SKILLS_SOURCE, useValue: skills },
        { provide: REPO_BOOTSTRAPPER, useValue: bootstrapper },
        RepoAccessService,
      ],
      exports: [REPO_TOKENS, PULL_REQUESTS, SKILLS_SOURCE, REPO_BOOTSTRAPPER],
    };
  }
}
