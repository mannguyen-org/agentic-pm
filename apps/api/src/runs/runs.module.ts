import { Module } from '@nestjs/common';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { RunResultsService } from './run-results.service.js';
import { RunsListService } from './runs-list.service.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';

/** RUN-03: run của agent, log realtime (SSE), huỷ run. RUN-04: artifact, PR, hoàn tất. */
@Module({
  imports: [ReviewsModule, TasksModule],
  controllers: [RunsController],
  providers: [RunsService, RunResultsService, RunsListService],
  exports: [RunsService],
})
export class RunsModule {}
