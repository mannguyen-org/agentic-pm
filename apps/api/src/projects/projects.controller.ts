import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import {
  CreateProjectDto,
  createProjectSchema,
  listProjectsQuery,
  ProjectDetailDto,
  ProjectSummaryDto,
  UpdateProjectDto,
  updateProjectSchema,
} from './dto.js';
import { ProjectsService } from './projects.service.js';

const READ_ROLES = ['pm', 'scheduler', 'runner', 'reporter'] as const;

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @ApiOperation({ summary: 'PM tạo dự án: sinh 8 phase P0–P7 + 7 gate G1–G7, P0 bắt đầu ngay' })
  @ApiBody({ type: CreateProjectDto })
  @ApiCreatedResponse({ type: ProjectDetailDto })
  @ApiConflictResponse({ description: 'Trùng code' })
  @ApiNotFoundResponse({ description: 'customerId không tồn tại' })
  @ApiForbiddenResponse({ description: 'Chỉ PM' })
  create(@Body() body: unknown, @CurrentPrincipal() p: Principal): Promise<ProjectDetailDto> {
    return this.projects.create(parseBody(createProjectSchema, body), p);
  }

  @Get()
  @Roles(...READ_ROLES)
  @ApiOperation({ summary: 'Danh sách dự án (mới nhất trước)' })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'paused', 'done'] })
  @ApiOkResponse({ type: ProjectSummaryDto, isArray: true })
  list(@Query() query: unknown): Promise<ProjectSummaryDto[]> {
    return this.projects.list(parseBody(listProjectsQuery, query).status);
  }

  @Get(':id')
  @Roles(...READ_ROLES)
  @ApiOperation({ summary: 'Chi tiết dự án: phase, gate, số câu hỏi blocking còn mở' })
  @ApiOkResponse({ type: ProjectDetailDto })
  @ApiNotFoundResponse()
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<ProjectDetailDto> {
    return this.projects.get(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Sửa tên, trạng thái (active/paused/done), ngân sách, stack. Không có xoá',
  })
  @ApiBody({ type: UpdateProjectDto })
  @ApiOkResponse({ type: ProjectDetailDto })
  @ApiNotFoundResponse()
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<ProjectDetailDto> {
    return this.projects.update(id, parseBody(updateProjectSchema, body), p);
  }
}
