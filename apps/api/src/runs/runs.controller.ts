import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  RUN_EVENT_KINDS,
  RUN_EXIT_STATUSES,
  type RunContext,
  type RunEvent,
  runEventBatchSchema,
  runFinishSchema,
} from '@agentic-pm/shared';
import type { Request, Response } from 'express';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import { type RunDto, RunsService, type SseFrame } from './runs.service.js';

const uuid = () => new ParseUUIDPipe();

export class RunEventDto {
  @ApiProperty({ minimum: 0 }) seq!: number;
  @ApiProperty() at!: string;
  @ApiProperty({ enum: RUN_EVENT_KINDS }) kind!: string;
  @ApiProperty({ maxLength: 8100 }) text!: string;
}

export class RunEventBatchDto {
  @ApiProperty({ type: RunEventDto, isArray: true, minItems: 1, maxItems: 500 })
  events!: RunEventDto[];
}

export class AppendResultDto {
  @ApiProperty() accepted!: number;
  @ApiProperty({ description: 'PM đã bấm huỷ: runner dừng Claude' }) cancelRequested!: boolean;
}

export class RunFinishDto {
  @ApiProperty({ enum: RUN_EXIT_STATUSES }) exitStatus!: string;
  @ApiProperty() tokensIn!: number;
  @ApiProperty() tokensOut!: number;
  @ApiProperty({ type: Number, nullable: true }) costUsd!: number | null;
}

export class RunResponseDto implements RunDto {
  @ApiProperty() id!: string;
  @ApiProperty() taskId!: string;
  @ApiProperty() model!: string;
  @ApiProperty({ type: String, nullable: true }) gitBranch!: string | null;
  @ApiProperty() startedAt!: string;
  @ApiProperty({ type: String, nullable: true }) endedAt!: string | null;
  @ApiProperty({ enum: RUN_EXIT_STATUSES, nullable: true }) exitStatus!: string | null;
  @ApiProperty() tokensIn!: number;
  @ApiProperty() tokensOut!: number;
  @ApiProperty({ example: '0.0123' }) costUsd!: string;
  @ApiProperty() cancelRequested!: boolean;
}

class RunProfileDto {
  @ApiProperty() role!: string;
  @ApiProperty() name!: string;
  @ApiProperty() model!: string;
  @ApiProperty() systemPrompt!: string;
  @ApiProperty({ type: String, isArray: true }) allowedTools!: string[];
  @ApiProperty() maxTurns!: number;
}

class RunTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() description!: string;
  @ApiProperty() skill!: string;
  @ApiProperty() phase!: string;
  @ApiProperty() projectName!: string;
  @ApiProperty({ type: 'array', items: {} }) inputRefs!: unknown[];
  @ApiPropertyOptional({ type: String, nullable: true }) dueDate!: string | null;
}

export class RunContextDto {
  @ApiProperty() runId!: string;
  @ApiProperty({ type: RunProfileDto }) profile!: RunProfileDto;
  @ApiProperty({ type: RunTaskDto }) task!: RunTaskDto;
  @ApiProperty() rework!: boolean;
  @ApiProperty() attempt!: number;
  @ApiProperty({ description: 'Markdown feedback của PM khi rework' }) feedback!: string;
}

function parseSeq(v: string | undefined, name: string): number | null {
  if (v === undefined || v === '') return null;
  if (!/^\d{1,9}$/.test(v)) throw new BadRequestException(`${name} phải là số nguyên ≥ 0`);
  return Number(v);
}

const frame = (f: SseFrame): string =>
  `${f.id !== undefined ? `id: ${f.id}\n` : ''}${f.event ? `event: ${f.event}\n` : ''}data: ${JSON.stringify(f.data)}\n\n`;

@ApiTags('runs')
@ApiBearerAuth()
@Controller()
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Post('tasks/:id/runs')
  @Roles('runner')
  @ApiOperation({ summary: 'Runner mở run cho task đang chạy, nhận ngữ cảnh dựng prompt (RUN-03)' })
  @ApiCreatedResponse({ type: RunContextDto })
  @ApiConflictResponse({ description: 'Task không ở trạng thái running' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  open(@Param('id', uuid()) id: string, @CurrentPrincipal() p: Principal): Promise<RunContext> {
    return this.runs.open(id, p);
  }

  @Post('runs/:id/events')
  @HttpCode(200)
  @Roles('runner')
  @ApiOperation({ summary: 'Runner đẩy log theo lô (idempotent theo seq)' })
  @ApiBody({ type: RunEventBatchDto })
  @ApiOkResponse({ type: AppendResultDto })
  @ApiConflictResponse({ description: 'Run đã kết thúc' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  append(@Param('id', uuid()) id: string, @Body() body: unknown): Promise<AppendResultDto> {
    return this.runs.append(id, parseBody(runEventBatchSchema, body).events);
  }

  @Get('runs/:id/events')
  @Roles('pm', 'reporter')
  @ApiOperation({ summary: 'Log của run (tối đa 5000 dòng sau `after`)' })
  @ApiQuery({ name: 'after', required: false, type: Number })
  @ApiOkResponse({ type: RunEventDto, isArray: true })
  @ApiNotFoundResponse()
  list(@Param('id', uuid()) id: string, @Query('after') after?: string): Promise<RunEvent[]> {
    return this.runs.events(id, parseSeq(after, 'after'));
  }

  @Get('runs/:id/stream')
  @Roles('pm')
  @ApiOperation({
    summary: 'Log realtime (SSE): phát lại log cũ, rồi log mới; event `end` khi run đóng',
  })
  @ApiProduces('text/event-stream')
  @ApiHeader({ name: 'Last-Event-ID', required: false, description: 'seq cuối đã nhận' })
  @ApiQuery({ name: 'after', required: false, type: Number })
  @ApiOkResponse({ description: 'text/event-stream' })
  @ApiNotFoundResponse()
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình REDIS_URL' })
  async stream(
    @Param('id', uuid()) id: string,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('after') after: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const from = parseSeq(lastEventId, 'Last-Event-ID') ?? parseSeq(after, 'after');
    const start = await this.runs.stream(id, from);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const stop = start(
      (f) => res.write(frame(f)),
      () => res.end(),
    );
    req.on('close', stop);
  }

  @Get('runs/:id')
  @Roles('pm', 'reporter')
  @ApiOperation({ summary: 'Chi tiết run' })
  @ApiOkResponse({ type: RunResponseDto })
  @ApiNotFoundResponse()
  get(@Param('id', uuid()) id: string): Promise<RunDto> {
    return this.runs.get(id);
  }

  @Post('runs/:id/cancel')
  @HttpCode(202)
  @Roles('pm')
  @ApiOperation({ summary: 'PM huỷ run đang chạy; task sẽ fail(cancelled) rồi bị block' })
  @ApiAcceptedResponse({ type: RunResponseDto })
  @ApiConflictResponse({ description: 'Run đã kết thúc' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  cancel(@Param('id', uuid()) id: string, @CurrentPrincipal() p: Principal): Promise<RunDto> {
    return this.runs.cancel(id, p);
  }

  @Post('runs/:id/finish')
  @HttpCode(200)
  @Roles('runner')
  @ApiOperation({ summary: 'Runner đóng run: kết quả, token, chi phí' })
  @ApiBody({ type: RunFinishDto })
  @ApiOkResponse({ type: RunResponseDto })
  @ApiConflictResponse({ description: 'Run đã kết thúc' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  finish(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<RunDto> {
    return this.runs.finish(id, parseBody(runFinishSchema, body), p);
  }
}
