import { ApiProperty } from '@nestjs/swagger';
import { RUN_EXIT_STATUSES } from '@agentic-pm/shared';
import { z } from 'zod';

/** Bộ lọc trạng thái của màn Agent Runs; `error` gom failed, timeout và budget_exceeded. */
export const RUN_LIST_FILTERS = ['running', 'success', 'error', 'cancelled'] as const;
export const RUN_LIST_STATUSES = ['running', ...RUN_EXIT_STATUSES] as const;
export const RUN_LIST_MAX = 200;

/** Con trỏ trang: `<startedAt ISO>|<run id>` của dòng cuối trang trước. */
const cursor = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\|[0-9a-f-]{36}$/i, 'con trỏ không hợp lệ')
  .transform((s) => {
    const [at = '', id = ''] = s.split('|');
    return { at: new Date(at), id };
  })
  .refine((c) => !Number.isNaN(c.at.getTime()), 'con trỏ không hợp lệ');

export const runListQuerySchema = z.object({
  projectId: z.uuid().optional(),
  status: z.enum(RUN_LIST_FILTERS).optional(),
  limit: z.coerce.number().int().min(1).max(RUN_LIST_MAX).default(50),
  before: cursor.optional(),
});
export type RunListQuery = z.infer<typeof runListQuerySchema>;

class RunListTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() status!: string;
  @ApiProperty() attempt!: number;
}

class RunListProjectDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
}

export class RunListItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: RUN_LIST_STATUSES,
    description: 'running khi chưa đóng, còn lại = exitStatus',
  })
  status!: (typeof RUN_LIST_STATUSES)[number];
  @ApiProperty({ enum: RUN_EXIT_STATUSES, nullable: true, type: String })
  exitStatus!: string | null;
  @ApiProperty() startedAt!: string;
  @ApiProperty({ type: String, nullable: true }) endedAt!: string | null;
  @ApiProperty({ description: 'PM đã bấm huỷ, runner chưa đóng run' }) cancelRequested!: boolean;
  @ApiProperty() model!: string;
  @ApiProperty() agentRole!: string;
  @ApiProperty({ type: String, nullable: true, description: 'skill@version' })
  skillVersion!: string | null;
  @ApiProperty() tokensIn!: number;
  @ApiProperty() tokensOut!: number;
  @ApiProperty({ description: 'USD' }) costUsd!: number;
  @ApiProperty({ type: String, nullable: true }) prUrl!: string | null;
  @ApiProperty({ type: RunListTaskDto }) task!: RunListTaskDto;
  @ApiProperty({ type: RunListProjectDto }) project!: RunListProjectDto;
}

export class RunListDto {
  @ApiProperty({ type: RunListItemDto, isArray: true }) runs!: RunListItemDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Truyền vào `before` để lấy trang sau',
  })
  next!: string | null;
}
