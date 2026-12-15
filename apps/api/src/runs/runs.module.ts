import { Module } from '@nestjs/common';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';

/** RUN-03: run của agent, log realtime (SSE), huỷ run. */
@Module({
  imports: [ReviewsModule],
  controllers: [RunsController],
  providers: [RunsService],
})
export class RunsModule {}
