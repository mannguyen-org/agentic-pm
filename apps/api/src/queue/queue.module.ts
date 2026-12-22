import { Module } from '@nestjs/common';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { QueueController } from './queue.controller.js';
import { QueueService } from './queue.service.js';

/** RUN-01: dispatcher giao task cho runner qua BullMQ. */
@Module({
  imports: [TasksModule, ReviewsModule],
  controllers: [QueueController],
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
