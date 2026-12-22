import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module.js';
import { RunsModule } from '../runs/runs.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { SchedulerController } from './scheduler.controller.js';
import { SchedulerService } from './scheduler.service.js';

/** SCH-01: job theo lịch (CLI cho Coolify Scheduled Tasks) và Run now. */
@Module({
  imports: [QueueModule, RunsModule, TasksModule],
  controllers: [SchedulerController],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
