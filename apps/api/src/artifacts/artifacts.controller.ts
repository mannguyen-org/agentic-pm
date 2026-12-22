import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators.js';
import { ArtifactsService } from './artifacts.service.js';
import { ArtifactContentDto, ArtifactSummaryDto } from './dto.js';

@ApiTags('artifacts')
@ApiBearerAuth()
@Controller()
export class ArtifactsController {
  constructor(private readonly artifacts: ArtifactsService) {}

  @Get('projects/:projectId/artifacts')
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Artifact của dự án: bản mới nhất mỗi đường dẫn, kèm số version' })
  @ApiOkResponse({ type: ArtifactSummaryDto, isArray: true })
  @ApiNotFoundResponse({ description: 'Không có dự án' })
  @ApiForbiddenResponse()
  list(@Param('projectId', ParseUUIDPipe) projectId: string): Promise<ArtifactSummaryDto[]> {
    return this.artifacts.list(projectId);
  }

  @Get('artifacts/:id/content')
  @Roles('pm', 'reporter')
  @ApiOperation({ summary: 'UI-05: nội dung văn bản của artifact (≤ 1 MB) cho màn hình duyệt' })
  @ApiOkResponse({ type: ArtifactContentDto })
  @ApiNotFoundResponse({ description: 'Không có artifact' })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình kho S3 (preview)' })
  @ApiForbiddenResponse()
  content(@Param('id', ParseUUIDPipe) id: string): Promise<ArtifactContentDto> {
    return this.artifacts.content(id);
  }
}
