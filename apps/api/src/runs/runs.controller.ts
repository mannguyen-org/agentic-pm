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
  ApiBadGatewayResponse,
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  ARTIFACT_TYPES,
  artifactUploadRequestSchema,
  RUN_EVENT_KINDS,
  RUN_EXIT_STATUSES,
  GATE_CODES,
  GATE_STATUSES,
  type RunContext,
  type RunEvent,
  runEventBatchSchema,
  runCompleteSchema,
  runFinishSchema,
} from '@agentic-pm/shared';
import type { Request, Response } from 'express';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import { type ArtifactDto, type RunCompleteDto, RunResultsService } from './run-results.service.js';
import { RunListDto, runListQuerySchema, RUN_LIST_FILTERS, RUN_LIST_MAX } from './runs-list.dto.js';
import { RunsListService } from './runs-list.service.js';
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

class RunGateDto {
  @ApiProperty({ enum: GATE_CODES }) code!: string;
  @ApiProperty({ enum: GATE_STATUSES }) status!: string;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
}

export class RunContextDto {
  @ApiProperty() runId!: string;
  @ApiProperty({ type: RunProfileDto }) profile!: RunProfileDto;
  @ApiProperty({ type: RunTaskDto }) task!: RunTaskDto;
  @ApiProperty() rework!: boolean;
  @ApiProperty() attempt!: number;
  @ApiProperty({ description: 'Markdown feedback của PM khi rework' }) feedback!: string;
  @ApiProperty({
    type: RunGateDto,
    isArray: true,
    description:
      'SKL-04: gate của các phase trước phase của task (G1 → G7); prompt ghi "Trạng thái gate"',
  })
  gates!: RunGateDto[];
}

class ArtifactFileDto {
  @ApiProperty({ description: 'Đường dẫn trong .agent/artifacts/' }) path!: string;
  @ApiProperty({ enum: ARTIFACT_TYPES }) type!: string;
  @ApiProperty({ minimum: 1, maximum: 20 * 1024 * 1024 }) size!: number;
}

export class ArtifactUploadRequestDto {
  @ApiProperty({ type: ArtifactFileDto, isArray: true, minItems: 1, maxItems: 50 })
  files!: ArtifactFileDto[];
}

class ArtifactUploadDto {
  @ApiProperty() path!: string;
  @ApiProperty({ description: 'URL PUT ký sẵn, hết hạn sau 15 phút' }) url!: string;
  @ApiProperty({ description: 'Gửi đúng header Content-Type này' }) contentType!: string;
}

export class ArtifactUploadsDto {
  @ApiProperty({ type: ArtifactUploadDto, isArray: true }) uploads!: ArtifactUploadDto[];
}

class ArtifactRefDto {
  @ApiProperty() path!: string;
  @ApiProperty({ enum: ARTIFACT_TYPES }) type!: string;
}

class RunResultDto {
  @ApiProperty({ maxLength: 4000 }) summary!: string;
  @ApiPropertyOptional() tests_added?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) coverage?: number;
  @ApiPropertyOptional({ type: String, isArray: true, maxItems: 20 }) open_questions?: string[];
  @ApiPropertyOptional({ type: ArtifactRefDto, isArray: true, maxItems: 50 })
  artifacts?: ArtifactRefDto[];
}

class StoryNoteDto {
  @ApiProperty() path!: string;
  @ApiProperty() message!: string;
}

class StoryCheckDto {
  @ApiProperty({ description: 'Số file .feature' }) total!: number;
  @ApiProperty({ description: 'Số story có đủ Given/When/Then' }) withAc!: number;
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) problems!: StoryNoteDto[];
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) warnings!: StoryNoteDto[];
}

class DesignOpenApiDto {
  @ApiProperty({ example: 'docs/02-design/openapi.yaml' }) path!: string;
  @ApiProperty() found!: boolean;
  @ApiProperty({ description: 'Số lỗi Spectral (severity error)' }) errors!: number;
  @ApiProperty() warnings!: number;
}

class DesignCheckDto {
  @ApiProperty({ description: 'Số sơ đồ Mermaid trong docs/02-design' }) diagrams!: number;
  @ApiProperty({ description: 'Số sơ đồ render được bằng mmdc' }) rendered!: number;
  @ApiProperty({ type: DesignOpenApiDto }) openapi!: DesignOpenApiDto;
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) problems!: StoryNoteDto[];
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) warnings!: StoryNoteDto[];
}

class MockCheckDto {
  @ApiProperty({ description: 'Số màn hình mock (design/mockups/**/*.html, trừ index)' })
  screens!: number;
  @ApiProperty({ description: 'Số ảnh cần chụp (màn hình × khổ desktop, mobile)' }) shots!: number;
  @ApiProperty({ description: 'Số ảnh chụp được' }) shotsOk!: number;
  @ApiProperty({ description: 'Số story @must/@should (hoặc chưa gắn MoSCoW)' })
  storiesRequired!: number;
  @ApiProperty({ description: 'Số story bắt buộc có ít nhất một màn hình' })
  storiesCovered!: number;
  @ApiProperty({ description: 'Số sơ đồ Mermaid trong docs/02-design/ui' }) diagrams!: number;
  @ApiProperty({ description: 'Số sơ đồ render được' }) rendered!: number;
  @ApiProperty({
    type: String,
    isArray: true,
    maxItems: 200,
    description: 'Story chưa có màn hình',
  })
  uncovered!: string[];
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) problems!: StoryNoteDto[];
  @ApiProperty({ type: StoryNoteDto, isArray: true, maxItems: 200 }) warnings!: StoryNoteDto[];
}

export class RunCompleteRequestDto {
  @ApiProperty({ type: RunResultDto, description: 'Nội dung .agent/result.json đã kiểm tra' })
  result!: RunResultDto;
  @ApiPropertyOptional({
    type: StoryCheckDto,
    description:
      'SKL-03: kết quả kiểm story Gherkin (run kickoff-docs); tự tick G2 stories_gherkin',
  })
  storyCheck?: StoryCheckDto;
  @ApiPropertyOptional({
    type: DesignCheckDto,
    description:
      'SKL-05: kết quả kiểm thiết kế (run system-design): Mermaid render, Spectral; ghi vào PR',
  })
  designCheck?: DesignCheckDto;
  @ApiPropertyOptional({
    type: MockCheckDto,
    description:
      'SKL-06: kết quả kiểm mock UI (run ui-design): độ phủ story, ảnh chụp; tự tick G3 mock_covers_stories',
  })
  mockCheck?: MockCheckDto;
}

class ArtifactResponseDto implements ArtifactDto {
  @ApiProperty() id!: string;
  @ApiProperty() path!: string;
  @ApiProperty({ enum: ARTIFACT_TYPES }) type!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'sha256' }) checksum!: string;
}

export class RunCompleteResponseDto implements RunCompleteDto {
  @ApiProperty() runId!: string;
  @ApiProperty() taskStatus!: string;
  @ApiProperty({ type: String, nullable: true, description: 'null khi branch không có commit' })
  prUrl!: string | null;
  @ApiProperty({ description: 'false: PR đã có từ lần chạy trước (rework)' }) prCreated!: boolean;
  @ApiProperty({ type: ArtifactResponseDto, isArray: true }) artifacts!: ArtifactResponseDto[];
  @ApiProperty({ type: String, isArray: true }) questionIds!: string[];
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
  constructor(
    private readonly runs: RunsService,
    private readonly results: RunResultsService,
    private readonly lists: RunsListService,
  ) {}

  @Get('runs')
  @Roles('pm', 'reporter')
  @ApiOperation({ summary: 'Danh sách run (mới nhất trước), lọc theo dự án và trạng thái' })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, enum: RUN_LIST_FILTERS })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `1–${RUN_LIST_MAX}, mặc định 50`,
  })
  @ApiQuery({
    name: 'before',
    required: false,
    type: String,
    description: '`next` của trang trước',
  })
  @ApiOkResponse({ type: RunListDto })
  listRuns(@Query() query: Record<string, unknown>): Promise<RunListDto> {
    return this.lists.list(parseBody(runListQuerySchema, query));
  }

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

  @Post('runs/:id/artifacts')
  @HttpCode(200)
  @Roles('runner')
  @ApiOperation({ summary: 'Runner xin URL upload artifact lên kho (RUN-04, 2a)' })
  @ApiBody({ type: ArtifactUploadRequestDto })
  @ApiOkResponse({ type: ArtifactUploadsDto })
  @ApiConflictResponse({ description: 'Run đã kết thúc hoặc task không chạy' })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình kho file' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  requestUploads(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<ArtifactUploadsDto> {
    return this.results.requestUploads(id, parseBody(artifactUploadRequestSchema, body), p);
  }

  @Post('runs/:id/complete')
  @HttpCode(200)
  @Roles('runner')
  @ApiOperation({
    summary: 'Runner báo run thành công: mở PR, ghi artifact, câu hỏi; task → awaiting_review',
  })
  @ApiBody({ type: RunCompleteRequestDto })
  @ApiOkResponse({ type: RunCompleteResponseDto })
  @ApiConflictResponse({
    description: 'Run chưa đóng với success, đã hoàn tất, hoặc task không chạy',
  })
  @ApiUnprocessableEntityResponse({ description: 'Artifact chưa có trên kho' })
  @ApiBadGatewayResponse({ description: 'GitHub lỗi khi mở PR' })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình GitHub App hoặc kho file' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  complete(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<RunCompleteDto> {
    return this.results.complete(id, parseBody(runCompleteSchema, body), p);
  }
}
