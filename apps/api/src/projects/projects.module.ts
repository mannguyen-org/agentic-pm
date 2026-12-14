import { Module } from '@nestjs/common';
import { QuestionsController } from '../questions/questions.controller.js';
import { QuestionsService } from '../questions/questions.service.js';
import { RequirementsController } from '../requirements/requirements.controller.js';
import { RequirementsService } from '../requirements/requirements.service.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

/** API-03: dự án, câu hỏi làm rõ yêu cầu, tài liệu yêu cầu. */
@Module({
  controllers: [ProjectsController, QuestionsController, RequirementsController],
  providers: [ProjectsService, QuestionsService, RequirementsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
