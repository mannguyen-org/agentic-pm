import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { ArtifactsController } from './artifacts.controller.js';
import { ArtifactsService } from './artifacts.service.js';

/** UI-04: tab Artifacts của trang chi tiết dự án. */
@Module({
  imports: [ProjectsModule],
  controllers: [ArtifactsController],
  providers: [ArtifactsService],
})
export class ArtifactsModule {}
