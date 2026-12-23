import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';

/** QA-02: KPI pilot theo dự án. */
@Module({
  imports: [ProjectsModule],
  controllers: [MetricsController],
  providers: [MetricsService],
})
export class MetricsModule {}
