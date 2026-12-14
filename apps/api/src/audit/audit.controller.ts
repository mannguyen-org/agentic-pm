import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators.js';
import { parseBody } from '../auth/dto.js';
import { AuditService } from './audit.service.js';
import { AuditPageDto, auditQuery } from './dto.js';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('projects/:id/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles('pm', 'reporter')
  @ApiOperation({ summary: 'Tra cứu audit log của dự án (PM, reporter), mới nhất trước' })
  @ApiQuery({ name: 'action', required: false, description: 'Tiền tố, ví dụ gate.' })
  @ApiQuery({ name: 'actor', required: false, description: 'pm:<email> hoặc <role>:<tên token>' })
  @ApiQuery({ name: 'entity', required: false })
  @ApiQuery({ name: 'from', required: false, description: 'ISO 8601' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO 8601' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1–100, mặc định 50' })
  @ApiOkResponse({ type: AuditPageDto })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  list(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: unknown,
  ): Promise<AuditPageDto> {
    return this.audit.list(id, parseBody(auditQuery, query));
  }
}
