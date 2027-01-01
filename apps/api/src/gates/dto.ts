import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GATE_CODES, PHASE_CODES } from '@agentic-pm/shared';
import { z } from 'zod';
import { ChecklistItemDto } from '../projects/dto.js';

const count = z.number().int().min(0).max(1_000_000);
const percent = z.number().min(0).max(100);

/** Số liệu đo được; openBlockingQuestions do API tự tính nên không nhận từ ngoài. */
export const metricsSchema = z
  .object({
    ciPassed: z.boolean().optional(),
    coverage: percent.optional(),
    reviewBlockers: count.optional(),
    previewHealthy: z.boolean().optional(),
    e2ePassRate: percent.optional(),
    openCriticalHighBugs: count.optional(),
    openCriticalHighVulns: count.optional(),
    smokePassed: z.boolean().optional(),
    storiesTotal: count.optional(),
    storiesWithoutAc: count.optional(),
    mockStoriesRequired: count.optional(),
    mockStoriesUncovered: count.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'không có số liệu nào' });
export type MetricsInput = z.infer<typeof metricsSchema>;

export const checklistPatchSchema = z.object({
  key: z.string().trim().min(1).max(100),
  checked: z.boolean(),
});

const feedback = z.string().trim().min(1).max(20000);
export const approveSchema = z.object({ feedback: feedback.optional() });
export const requestChangesSchema = z.object({
  feedback,
  taskIds: z
    .array(z.uuid())
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'trùng task' }),
});
export const rejectSchema = z.object({ feedback });

export class MetricsDto {
  @ApiPropertyOptional() ciPassed?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) coverage?: number;
  @ApiPropertyOptional({ description: 'Số comment mức blocker của Reviewer' })
  reviewBlockers?: number;
  @ApiPropertyOptional() previewHealthy?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) e2ePassRate?: number;
  @ApiPropertyOptional() openCriticalHighBugs?: number;
  @ApiPropertyOptional({ description: 'Đã trừ các exception được ký' })
  openCriticalHighVulns?: number;
  @ApiPropertyOptional() smokePassed?: boolean;
  @ApiPropertyOptional({ description: 'SKL-03: số story (.feature)' }) storiesTotal?: number;
  @ApiPropertyOptional({ description: 'SKL-03: số story thiếu Given/When/Then' })
  storiesWithoutAc?: number;
  @ApiPropertyOptional({ description: 'SKL-06: số story @must/@should cần màn mock' })
  mockStoriesRequired?: number;
  @ApiPropertyOptional({ description: 'SKL-06: số story chưa có màn mock (ảnh chụp lỗi tính ≥ 1)' })
  mockStoriesUncovered?: number;
}
export class ChecklistPatchDto {
  @ApiProperty({ example: 'scope_clear' }) key!: string;
  @ApiProperty() checked!: boolean;
}
export class ApproveGateDto {
  @ApiPropertyOptional() feedback?: string;
}
export class RequestChangesDto {
  @ApiProperty() feedback!: string;
  @ApiProperty({ type: String, isArray: true, description: 'Task của phase cần làm lại' })
  taskIds!: string[];
}
export class RejectGateDto {
  @ApiProperty({ description: 'Lý do No-Go' }) feedback!: string;
}
class ReadinessDto {
  @ApiProperty() ready!: boolean;
  @ApiProperty({
    type: String,
    isArray: true,
    example: ['phase_not_awaiting_gate', 'checklist:scope_clear'],
  })
  blockers!: string[];
}
export class GateDetailDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: GATE_CODES }) code!: string;
  @ApiProperty({ example: 'Yêu cầu' }) name!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty({ enum: PHASE_CODES }) phase!: string;
  @ApiProperty({ enum: ['pending', 'active', 'awaiting_gate', 'approved'] }) phaseStatus!: string;
  @ApiProperty({ enum: ['open', 'approved', 'rejected'] }) status!: string;
  @ApiProperty({ type: ChecklistItemDto, isArray: true }) checklist!: ChecklistItemDto[];
  @ApiProperty({ type: MetricsDto }) metrics!: MetricsDto;
  @ApiProperty({ type: Date, nullable: true }) decidedAt!: Date | null;
  @ApiProperty({ type: ReadinessDto }) readiness!: ReadinessDto;
}
