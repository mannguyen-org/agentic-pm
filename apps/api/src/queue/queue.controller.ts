import { Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/policy.js';
import { CurrentPrincipal, Roles } from '../auth/decorators.js';
import { QueueService } from './queue.service.js';

export class DispatchResultDto {
  @ApiProperty({ type: String, isArray: true, description: 'Task vừa được giao cho runner' })
  dispatched!: string[];
}

@ApiTags('queue')
@ApiBearerAuth()
@Controller('queue')
export class QueueController {
  constructor(private readonly queue: QueueService) {}

  @Post('dispatch')
  @HttpCode(200)
  @Roles('pm', 'scheduler')
  @ApiOperation({
    summary: 'Giao task queued vào chỗ trống (daily-run, watchdog); tự chạy sau mỗi transition',
  })
  @ApiOkResponse({ type: DispatchResultDto })
  @ApiForbiddenResponse()
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình REDIS_URL' })
  async dispatch(@CurrentPrincipal() actor: Principal): Promise<DispatchResultDto> {
    return { dispatched: await this.queue.dispatch(actor) };
  }
}
