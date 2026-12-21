import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators.js';
import { ArtifactsService } from './artifacts.service.js';
import { ArtifactSummaryDto } from './dto.js';

@ApiTags('artifacts')
@ApiBearerAuth()
@Controller('projects/:projectId/artifacts')
export class ArtifactsController {
  constructor(private readonly artifacts: ArtifactsService) {}

  @Get()
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Artifact của dự án: bản mới nhất mỗi đường dẫn, kèm số version' })
  @ApiOkResponse({ type: ArtifactSummaryDto, isArray: true })
  @ApiNotFoundResponse({ description: 'Không có dự án' })
  @ApiForbiddenResponse()
  list(@Param('projectId', ParseUUIDPipe) projectId: string): Promise<ArtifactSummaryDto[]> {
    return this.artifacts.list(projectId);
  }
}
