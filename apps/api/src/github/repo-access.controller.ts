import { Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/policy.js';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { RepoAccessService } from './repo-access.service.js';

export class RepoAccessDto {
  @ApiProperty({ example: 'https://github.com/<org>/<repo>.git' }) cloneUrl!: string;
  @ApiProperty({ description: 'Installation token 1 repo (contents, pull_requests), ~60 phút' })
  token!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty({ example: 'agent/<taskId>' }) branch!: string;
}

@ApiTags('runner')
@ApiBearerAuth()
@Controller('tasks/:id/repo-access')
export class RepoAccessController {
  constructor(private readonly access: RepoAccessService) {}

  @Post()
  @HttpCode(200)
  @Roles('runner')
  @ApiOperation({ summary: 'Runner xin token truy cập repo dự án cho task đang chạy (RUN-02)' })
  @ApiOkResponse({ type: RepoAccessDto })
  @ApiConflictResponse({ description: 'Task không running, dự án chưa có repo, repo ngoài org' })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình GitHub App' })
  grant(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentPrincipal() actor: Principal,
  ): Promise<RepoAccessDto> {
    return this.access.grant(id, actor);
  }
}
