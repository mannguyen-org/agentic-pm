import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import {
  StartPhaseDto,
  CreateTaskDto,
  createTaskSchema,
  ReviewDecisionDto,
  reviewSchema,
  TaskDto,
  TransitionDto,
  transitionSchema,
  UpdateTaskDto,
  updateTaskSchema,
} from './dto.js';
import { TasksService } from './tasks.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('tasks')
@ApiBearerAuth()
@Controller()
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Post('projects/:projectId/tasks')
  @ApiOperation({ summary: 'Tạo task (draft) trong phase đang active' })
  @ApiBody({ type: CreateTaskDto })
  @ApiCreatedResponse({ type: TaskDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'Phase chưa active' })
  create(
    @Param('projectId', uuid()) projectId: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    return this.tasks.create(projectId, parseBody(createTaskSchema, body), p);
  }

  @Get('projects/:projectId/tasks')
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Task của dự án (kèm allowedEvents theo vai trò người gọi)' })
  @ApiOkResponse({ type: TaskDto, isArray: true })
  @ApiNotFoundResponse()
  list(
    @Param('projectId', uuid()) projectId: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto[]> {
    return this.tasks.list(projectId, p);
  }

  @Get('tasks/:id')
  @Roles('pm', 'scheduler', 'runner', 'reporter')
  @ApiOperation({ summary: 'Chi tiết task' })
  @ApiOkResponse({ type: TaskDto })
  @ApiNotFoundResponse()
  get(@Param('id', uuid()) id: string, @CurrentPrincipal() p: Principal): Promise<TaskDto> {
    return this.tasks.get(id, p);
  }

  @Patch('tasks/:id')
  @ApiOperation({ summary: 'Sửa task khi còn draft (dependsOn kiểm tra vòng)' })
  @ApiBody({ type: UpdateTaskDto })
  @ApiOkResponse({ type: TaskDto })
  @ApiConflictResponse({ description: 'Không còn draft hoặc phụ thuộc tạo vòng' })
  update(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    return this.tasks.update(id, parseBody(updateTaskSchema, body), p);
  }

  @Post('projects/:projectId/start')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Đưa task draft của phase hiện tại vào hàng đợi (dự án tạo với startFirstPhase=false). Gọi lại an toàn',
  })
  @ApiOkResponse({ type: StartPhaseDto })
  @ApiNotFoundResponse()
  @ApiForbiddenResponse({ description: 'Chỉ PM' })
  @ApiConflictResponse({ description: 'Dự án không ở trạng thái active' })
  start(
    @Param('projectId', uuid()) projectId: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<StartPhaseDto> {
    return this.tasks.startCurrentPhase(projectId, p);
  }

  @Post('tasks/:id/transitions')
  @HttpCode(200)
  @Roles('pm', 'scheduler', 'runner')
  @ApiOperation({ summary: 'Bắn sự kiện state machine (queue, start, complete, fail, …)' })
  @ApiBody({ type: TransitionDto })
  @ApiOkResponse({ type: TaskDto })
  @ApiBadRequestResponse({ description: 'Sự kiện lạ hoặc fail thiếu reason' })
  @ApiForbiddenResponse({ description: 'Vai trò không được bắn sự kiện này' })
  @ApiConflictResponse({
    description:
      'Transition không hợp lệ, guard không qua (details = [tên guard]) hoặc xung đột đồng thời',
  })
  transition(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    return this.tasks.transition(id, parseBody(transitionSchema, body), p);
  }

  @Post('tasks/:id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'PM duyệt task (feedback, comment tuỳ chọn)' })
  @ApiBody({ type: ReviewDecisionDto })
  @ApiOkResponse({ type: TaskDto })
  @ApiConflictResponse({ description: 'Task không ở awaiting_review' })
  approve(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    return this.tasks.transition(id, { event: 'approve', ...parseBody(reviewSchema, body) }, p);
  }

  @Post('tasks/:id/request-changes')
  @HttpCode(200)
  @ApiOperation({ summary: 'Trả về kèm feedback và comment gắn artifact (agent làm lại)' })
  @ApiBody({ type: ReviewDecisionDto })
  @ApiOkResponse({ type: TaskDto })
  @ApiBadRequestResponse({ description: 'Thiếu feedback/comment, artifact khác dự án, anchor sai' })
  requestChanges(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    const input = parseBody(reviewSchema, body);
    return this.tasks.transition(id, { event: 'request_changes', ...input }, p);
  }

  @Post('tasks/:id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Huỷ task (bắt buộc lý do)' })
  @ApiBody({ type: ReviewDecisionDto })
  @ApiOkResponse({ type: TaskDto })
  reject(
    @Param('id', uuid()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<TaskDto> {
    return this.tasks.transition(id, { event: 'reject', ...parseBody(reviewSchema, body) }, p);
  }
}
