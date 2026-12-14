import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../auth/decorators.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { API_VERSION } from '../version.js';

export class HealthDto {
  @ApiProperty({ enum: ['ok'] }) status!: 'ok';
  @ApiProperty({ example: '0.0.0' }) version!: string;
  @ApiProperty({ type: String, nullable: true, example: 'e5a7e9e' }) commit!: string | null;
  @ApiProperty({ example: 120 }) uptimeS!: number;
  @ApiProperty({ enum: ['configured', 'not_configured'] }) db!: 'configured' | 'not_configured';
}

export class ReadyDto {
  @ApiProperty({ enum: ['ok'] }) status!: 'ok';
  @ApiProperty({ enum: ['up'] }) db!: 'up';
}

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Liveness cho Coolify: tiến trình còn sống, không kiểm DB' })
  @ApiOkResponse({ type: HealthDto })
  check(): HealthDto {
    return {
      status: 'ok',
      version: API_VERSION,
      commit: this.config.commit,
      uptimeS: Math.round(process.uptime()),
      db: this.prisma.isConfigured ? 'configured' : 'not_configured',
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: DB trả lời SELECT 1' })
  @ApiOkResponse({ type: ReadyDto })
  @ApiServiceUnavailableResponse({ description: 'Chưa cấu hình DB hoặc DB không trả lời' })
  async ready(): Promise<ReadyDto> {
    if (!this.prisma.isConfigured) throw new ServiceUnavailableException('Chưa cấu hình database');
    if (!(await this.prisma.ping()))
      throw new ServiceUnavailableException('Database không trả lời');
    return { status: 'ok', db: 'up' };
  }
}
