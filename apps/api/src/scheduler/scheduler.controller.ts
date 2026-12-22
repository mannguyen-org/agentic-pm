import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { SCHEDULER_JOBS } from '@agentic-pm/shared';
import type { Principal } from '../auth/policy.js';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import { JOB_LIST_MAX, JobExecutionDto, jobListQuerySchema, jobParamSchema } from './dto.js';
import { SchedulerService } from './scheduler.service.js';

@ApiTags('jobs')
@ApiBearerAuth()
@Controller('jobs')
export class SchedulerController {
  constructor(private readonly scheduler: SchedulerService) {}

  @Post(':job/run')
  @HttpCode(200)
  @Roles('pm', 'scheduler')
  @ApiOperation({
    summary:
      'Chạy một job ngay (Run now của PM, hoặc scheduler). Lần trước còn đang chạy → trả skipped',
  })
  @ApiParam({ name: 'job', enum: SCHEDULER_JOBS })
  @ApiOkResponse({ type: JobExecutionDto })
  @ApiBadRequestResponse({ description: 'Job không có trong lịch' })
  @ApiForbiddenResponse()
  run(@Param('job') job: string, @CurrentPrincipal() p: Principal): Promise<JobExecutionDto> {
    return this.scheduler.run(parseBody(jobParamSchema, job), p);
  }

  @Get('executions')
  @Roles('pm', 'scheduler', 'reporter')
  @ApiOperation({ summary: 'Lịch sử chạy job (mới nhất trước)' })
  @ApiQuery({ name: 'job', required: false, enum: SCHEDULER_JOBS })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `1–${JOB_LIST_MAX}, mặc định 50`,
  })
  @ApiOkResponse({ type: JobExecutionDto, isArray: true })
  @ApiBadRequestResponse()
  list(@Query() query: Record<string, unknown>): Promise<JobExecutionDto[]> {
    const q = parseBody(jobListQuerySchema, query);
    return this.scheduler.list(q.job ? { job: q.job, limit: q.limit } : { limit: q.limit });
  }
}
