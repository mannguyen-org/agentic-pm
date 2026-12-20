import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardDto } from './dto.js';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Roles('pm', 'reporter')
  @ApiOperation({
    summary: 'Dashboard: KPI, bảng dự án, Review Inbox rút gọn, lịch hôm nay (giờ Việt Nam)',
  })
  @ApiOkResponse({ type: DashboardDto })
  @ApiForbiddenResponse()
  get(): Promise<DashboardDto> {
    return this.dashboard.get();
  }
}
