import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module.js';
import { GatesController } from './gates.controller.js';
import { GatesService } from './gates.service.js';

/** API-05: Phase & Gate engine. */
@Module({
  imports: [ProjectsModule],
  controllers: [GatesController],
  providers: [GatesService],
  exports: [GatesService],
})
export class GatesModule {}
