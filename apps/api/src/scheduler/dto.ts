import { ApiProperty } from '@nestjs/swagger';
import { JOB_EXECUTION_STATUSES, SCHEDULER_JOBS } from '@agentic-pm/shared';
import { z } from 'zod';

export const JOB_LIST_MAX = 200;

export const jobParamSchema = z.enum(SCHEDULER_JOBS);

export const jobListQuerySchema = z.object({
  job: z.enum(SCHEDULER_JOBS).optional(),
  limit: z.coerce.number().int().min(1).max(JOB_LIST_MAX).default(50),
});

export class JobExecutionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: SCHEDULER_JOBS }) job!: string;
  @ApiProperty({
    enum: ['cron', 'manual'],
    description: 'cron: Coolify Scheduled Task; manual: Run now',
  })
  trigger!: string;
  @ApiProperty({ description: 'Người/dịch vụ kích hoạt' }) triggeredBy!: string;
  @ApiProperty({ enum: JOB_EXECUTION_STATUSES }) status!: string;
  @ApiProperty() startedAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) endedAt!: Date | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Kết quả: task đã giao, run đã gỡ, ghi chú…',
  })
  result!: unknown;
  @ApiProperty({ type: String, nullable: true }) error!: string | null;
}
