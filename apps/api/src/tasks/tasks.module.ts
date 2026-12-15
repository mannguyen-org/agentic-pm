import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { TasksController } from './tasks.controller.js';
import { TaskHooks } from '../workflow/task-hooks.js';
import { TasksService } from './tasks.service.js';

/** API-04: workflow engine (state machine Task + outbox domain_event). */
@Module({
  imports: [ProjectsModule],
  controllers: [TasksController],
  providers: [TasksService, TaskHooks],
  exports: [TasksService, TaskHooks],
})
export class TasksModule {}
