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
import { ProjectMetricsDto } from './dto.js';
import { MetricsService } from './metrics.service.js';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get(':id/metrics')
  @Roles('pm', 'reporter')
  @ApiOperation({
    summary: 'KPI pilot của dự án: first-pass approval, thời gian chờ duyệt, chi phí (QA-02)',
  })
  @ApiOkResponse({ type: ProjectMetricsDto })
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  get(@Param('id', ParseUUIDPipe) id: string): Promise<ProjectMetricsDto> {
    return this.metrics.project(id);
  }
}
