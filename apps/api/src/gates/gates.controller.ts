import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import {
  ApproveGateDto,
  approveSchema,
  ChecklistPatchDto,
  checklistPatchSchema,
  GateDetailDto,
  MetricsDto,
  metricsSchema,
  RejectGateDto,
  rejectSchema,
  RequestChangesDto,
  requestChangesSchema,
} from './dto.js';
import { GatesService } from './gates.service.js';

const uuid = () => new ParseUUIDPipe();

/** Quyết định ở gate chỉ PM làm (mặc định của AuthGuard khi không có @Roles). */
@ApiTags('gates')
@ApiBearerAuth()
@Controller('gates/:id')
export class GatesController {
  constructor(private readonly gates: GatesService) {}

  @Get()
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Gate: checklist (mục auto tính theo số liệu), readiness' })
  @ApiOkResponse({ type: GateDetailDto })
  @ApiNotFoundResponse()
  get(@Param('id', uuid()) id: string): Promise<GateDetailDto> {
    return this.gates.get(id);
  }

  @Patch('checklist')
  @ApiOperation({ summary: 'PM tick / bỏ tick mục không đo được' })
  @ApiBody({ type: ChecklistPatchDto })
  @ApiOkResponse({ type: GateDetailDto })
  @ApiBadRequestResponse({ description: 'Mục auto hoặc key lạ' })
  @ApiConflictResponse({ description: 'Gate không còn open' })
  setChecklistItem(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    const { key, checked } = parseBody(checklistPatchSchema, body);
    return this.gates.setChecklistItem(id, key, checked, p);
  }

  @Post('metrics')
  @HttpCode(200)
  @Roles('pm', 'scheduler', 'runner')
  @ApiOperation({ summary: 'Gửi số liệu đo được (CI, coverage, bug, lỗ hổng…), tự tick mục auto' })
  @ApiBody({ type: MetricsDto })
  @ApiOkResponse({ type: GateDetailDto })
  @ApiConflictResponse({ description: 'Gate không còn open' })
  recordMetrics(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    return this.gates.recordMetrics(id, parseBody(metricsSchema, body), p);
  }

  @Post('approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve gate: mở phase sau, sinh task theo template' })
  @ApiBody({ type: ApproveGateDto })
  @ApiOkResponse({ type: GateDetailDto })
  @ApiConflictResponse({ description: 'Chưa đủ điều kiện: error.details = blockers' })
  approve(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    return this.gates.approve(id, parseBody(approveSchema, body).feedback, p);
  }

  @Post('request-changes')
  @HttpCode(200)
  @ApiOperation({ summary: 'Yêu cầu làm lại: tạo task rework, phase quay lại active' })
  @ApiBody({ type: RequestChangesDto })
  @ApiOkResponse({ type: GateDetailDto })
  requestChanges(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    const { feedback, taskIds } = parseBody(requestChangesSchema, body);
    return this.gates.requestChanges(id, feedback, taskIds, p);
  }

  @Post('reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'No-Go: gate rejected, dự án paused' })
  @ApiBody({ type: RejectGateDto })
  @ApiOkResponse({ type: GateDetailDto })
  reject(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    return this.gates.reject(id, parseBody(rejectSchema, body).feedback, p);
  }

  @Post('reopen')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mở lại gate đã reject, dự án active lại' })
  @ApiOkResponse({ type: GateDetailDto })
  reopen(
    @Param('id', uuid()) id: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<GateDetailDto> {
    return this.gates.reopen(id, p);
  }
}
