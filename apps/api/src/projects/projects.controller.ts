import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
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
  ProjectListItemDto,
  ProjectWithRepoDto,
  UpdateProjectDto,
  updateProjectSchema,
} from './dto.js';
import { ProjectRepoService } from './project-repo.service.js';
import { ProjectsService } from './projects.service.js';

const READ_ROLES = ['pm', 'scheduler', 'runner', 'reporter'] as const;

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly repos: ProjectRepoService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      'PM tạo dự án: sinh 8 phase P0–P7 + 7 gate G1–G7, P0 bắt đầu ngay; tạo repo GitHub từ template (GH-03)',
  })
  @ApiBody({ type: CreateProjectDto })
  @ApiCreatedResponse({
    type: ProjectWithRepoDto,
    description: 'GitHub lỗi không làm hỏng việc tạo dự án: xem repoBootstrap',
  })
  @ApiConflictResponse({ description: 'Trùng code' })
  @ApiNotFoundResponse({ description: 'customerId không tồn tại' })
  @ApiForbiddenResponse({ description: 'Chỉ PM' })
  async create(
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<ProjectWithRepoDto> {
    const input = parseBody(createProjectSchema, body);
    const project = await this.projects.create(input, p);
    if (!input.bootstrapRepo) {
      return { ...project, repoBootstrap: { status: 'skipped', warnings: [], error: null } };
    }
    const repoBootstrap = await this.repos.bootstrap(project.id, p, { soft: true });
    return { ...(await this.projects.get(project.id)), repoBootstrap };
  }

  @Post(':id/repo')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Tạo (hoặc tạo lại sau lỗi) repo GitHub của dự án từ template: labels, CODEOWNERS, branch protection. Gọi lại an toàn',
  })
  @ApiOkResponse({ type: ProjectWithRepoDto })
  @ApiNotFoundResponse()
  @ApiForbiddenResponse({ description: 'Chỉ PM' })
  @ApiConflictResponse({ description: 'Repo cùng tên đã có và không sinh từ template' })
  @ApiBadGatewayResponse({ description: 'GitHub lỗi, gọi lại sau' })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình GITHUB_TEMPLATE_REPO / GitHub App' })
  async bootstrapRepo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<ProjectWithRepoDto> {
    const repoBootstrap = await this.repos.bootstrap(id, p, { soft: false });
    return { ...(await this.projects.get(id)), repoBootstrap };
  }

  @Get()
  @Roles(...READ_ROLES)
  @ApiOperation({
    summary: 'Danh sách dự án (mới nhất trước), kèm tiến độ, việc chờ PM, chi phí agent',
  })
  @ApiQuery({ name: 'status', required: false, enum: ['active', 'paused', 'done'] })
  @ApiOkResponse({ type: ProjectListItemDto, isArray: true })
  list(@Query() query: unknown): Promise<ProjectListItemDto[]> {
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
