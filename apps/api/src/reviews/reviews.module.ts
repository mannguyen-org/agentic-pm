import { Module } from '@nestjs/common';
import { GatesModule } from '../gates/gates.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ReviewViewService } from './review-view.service.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';

/** API-06: Review Inbox, lịch sử review, feedback cho rework. */
@Module({
  imports: [ProjectsModule, GatesModule],
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewViewService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
