import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import type { Principal } from '../auth/policy.js';
import {
  CreatedUploadDto,
  CreateUploadDto,
  createUploadSchema,
  DownloadDto,
  RequirementFileDto,
} from './dto.js';
import { RequirementsService } from './requirements.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('requirements')
@ApiBearerAuth()
@Controller('projects/:projectId/requirements')
export class RequirementsController {
  constructor(private readonly requirements: RequirementsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Xin presigned URL để upload tài liệu yêu cầu (PDF, DOCX, MD, TXT, PNG, JPG, WEBP; ≤ 50 MB)',
    description: 'Trình duyệt PUT file lên `upload.url` với đúng header, rồi gọi `…/complete`.',
  })
  @ApiBody({ type: CreateUploadDto })
  @ApiCreatedResponse({ type: CreatedUploadDto })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình kho S3 (preview)' })
  create(
    @Param('projectId', uuid()) projectId: string,
    @Body() body: unknown,
    @CurrentPrincipal() p: Principal,
  ): Promise<CreatedUploadDto> {
    return this.requirements.createUpload(projectId, parseBody(createUploadSchema, body), p);
  }

  @Post(':fid/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Xác nhận đã upload: API kiểm file trên kho, lưu sha256' })
  @ApiOkResponse({ type: RequirementFileDto })
  @ApiConflictResponse({ description: 'Chưa thấy file trên kho' })
  @ApiUnprocessableEntityResponse({ description: 'File khác khai báo, đã xoá' })
  complete(
    @Param('projectId', uuid()) projectId: string,
    @Param('fid', uuid()) fid: string,
    @CurrentPrincipal() p: Principal,
  ): Promise<RequirementFileDto> {
    return this.requirements.complete(projectId, fid, p);
  }

  @Get()
  @Roles('pm', 'runner')
  @ApiOperation({ summary: 'Danh sách tài liệu yêu cầu của dự án' })
  @ApiOkResponse({ type: RequirementFileDto, isArray: true })
  list(@Param('projectId', uuid()) projectId: string): Promise<RequirementFileDto[]> {
    return this.requirements.list(projectId);
  }

  @Get(':fid/download')
  @Roles('pm', 'runner')
  @ApiOperation({ summary: 'Presigned URL tải file (5 phút)' })
  @ApiOkResponse({ type: DownloadDto })
  @ApiConflictResponse({ description: 'File chưa upload xong' })
  download(
    @Param('projectId', uuid()) projectId: string,
    @Param('fid', uuid()) fid: string,
  ): Promise<DownloadDto> {
    return this.requirements.download(projectId, fid);
  }
}
