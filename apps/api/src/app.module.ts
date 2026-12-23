import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AllExceptionsFilter } from './common/http-exception.filter.js';
import type { AppConfig } from './config/config.js';
import { ConfigModule } from './config/config.module.js';
import { ArtifactsModule } from './artifacts/artifacts.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { GatesModule } from './gates/gates.module.js';
import { HealthModule } from './health/health.module.js';
import { loggerModule } from './logger/logger.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import type {
  PullRequests,
  RepoBootstrapper,
  RepoTokenProvider,
  SkillsSource,
} from '@agentic-pm/github-app';
import { GithubModule } from './github/github.module.js';
import type { ObjectStorage } from './storage/object-storage.js';
import { QueueModule } from './queue/queue.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';
import { RunsModule } from './runs/runs.module.js';
import { SchedulerModule } from './scheduler/scheduler.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TasksModule } from './tasks/tasks.module.js';

/** Thay thế phụ thuộc ngoài trong test (kho S3 giả). */
export interface AppOverrides {
  storage?: ObjectStorage;
  /** GitHub giả (RUN-02). */
  repoTokens?: RepoTokenProvider;
  /** Mở PR giả (RUN-04). */
  pullRequests?: PullRequests;
  /** Repo skills giả (SKL-01). */
  skillsSource?: SkillsSource;
  /** Tạo repo dự án giả (GH-03). */
  repoBootstrapper?: RepoBootstrapper;
}

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, overrides: AppOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        loggerModule(config),
        PrismaModule,
        StorageModule.forRoot(config, overrides.storage),
        GithubModule.forRoot(
          config,
          overrides.repoTokens,
          overrides.pullRequests,
          overrides.skillsSource,
          overrides.repoBootstrapper,
        ),
        AuthModule,
        HealthModule,
        ProjectsModule,
        TasksModule,
        GatesModule,
        ReviewsModule,
        DashboardModule,
        ArtifactsModule,
        AuditModule,
        QueueModule,
        RunsModule,
        SchedulerModule,
        ReportsModule,
        MetricsModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    };
  }
}
