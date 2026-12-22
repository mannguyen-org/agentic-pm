import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/policy.js';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { DailyReportDto } from './dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('daily')
  @Roles('pm', 'reporter')
  @ApiOperation({
    summary: 'Báo cáo hằng ngày cho Hermes (Telegram 18:00): JSON §13.1 + tin soạn sẵn',
  })
  @ApiOkResponse({ type: DailyReportDto })
  @ApiForbiddenResponse()
  daily(@CurrentPrincipal() p: Principal): Promise<DailyReportDto> {
    return this.reports.daily(p);
  }
}
