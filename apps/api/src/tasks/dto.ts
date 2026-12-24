import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AGENT_ROLES,
  PHASE_CODES,
  TASK_EVENTS,
  TASK_FAILURES,
  TASK_STATES,
  reviewAnchorSchema,
  type TaskEvent,
} from '@agentic-pm/shared';
import { z } from 'zod';

export const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;

const dependsOn = z
  .array(z.uuid())
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: 'trùng task phụ thuộc',
  });
const inputRefs = z.array(z.string().trim().min(1).max(2000)).max(50);

export const createTaskSchema = z.object({
  phase: z.enum(PHASE_CODES),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20000).optional(),
  agentRole: z.enum(AGENT_ROLES),
  skill: z.string().trim().min(1).max(100),
  priority: z.enum(PRIORITIES).optional(),
  dueDate: z.coerce.date().nullable().optional(),
  inputRefs: inputRefs.optional(),
  dependsOn: dependsOn.optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(20000).optional(),
    skill: z.string().trim().min(1).max(100).optional(),
    priority: z.enum(PRIORITIES).optional(),
    dueDate: z.coerce.date().nullable().optional(),
    inputRefs: inputRefs.optional(),
    dependsOn: dependsOn.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'không có trường nào để cập nhật' });
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

const REVIEW_EVENTS = ['approve', 'request_changes', 'reject'] as const;
type PlainEvent = Exclude<TaskEvent, 'fail' | (typeof REVIEW_EVENTS)[number]>;
const PLAIN_EVENTS = TASK_EVENTS.filter(
  (e) => e !== 'fail' && !(REVIEW_EVENTS as readonly string[]).includes(e),
) as [PlainEvent, ...PlainEvent[]];

/** Comment của PM khi duyệt (API-06): gắn artifact + vị trí, gửi cùng quyết định (4a). */
export const reviewCommentSchema = z
  .object({
    artifactId: z.uuid().optional(),
    anchor: reviewAnchorSchema.optional(),
    body: z.string().trim().min(1).max(5000),
  })
  .strict();
export const reviewSchema = z
  .object({
    feedback: z.string().trim().min(1).max(20000).optional(),
    comments: z.array(reviewCommentSchema).max(100).optional(),
  })
  .strict();
export type ReviewInput = z.infer<typeof reviewSchema>;

export const transitionSchema = z.discriminatedUnion('event', [
  /** fail bắt buộc kèm lý do (lưu vào task.last_failure). */
  z.object({ event: z.literal('fail'), reason: z.enum(TASK_FAILURES) }).strict(),
  /** Quyết định của PM: ghi review kèm feedback / comment (API-06, lựa chọn 1a). */
  reviewSchema.extend({ event: z.enum(REVIEW_EVENTS) }).strict(),
  z.object({ event: z.enum(PLAIN_EVENTS) }).strict(),
]);
export type TransitionInput = z.infer<typeof transitionSchema>;

export class CreateTaskDto {
  @ApiProperty({ enum: PHASE_CODES, example: 'P0' }) phase!: string;
  @ApiProperty({ example: 'Phỏng vấn khách hàng' }) title!: string;
  @ApiPropertyOptional() description?: string;
  @ApiProperty({ enum: AGENT_ROLES }) agentRole!: string;
  @ApiProperty({ example: 'discovery' }) skill!: string;
  @ApiPropertyOptional({ enum: PRIORITIES, default: 'medium' }) priority?: string;
  @ApiPropertyOptional({ type: Date, nullable: true }) dueDate?: Date | null;
  @ApiPropertyOptional({ type: String, isArray: true }) inputRefs?: string[];
  @ApiPropertyOptional({ type: String, isArray: true, description: 'ID task cùng dự án' })
  dependsOn?: string[];
}
export class UpdateTaskDto {
  @ApiPropertyOptional() title?: string;
  @ApiPropertyOptional() description?: string;
  @ApiPropertyOptional() skill?: string;
  @ApiPropertyOptional({ enum: PRIORITIES }) priority?: string;
  @ApiPropertyOptional({ type: Date, nullable: true }) dueDate?: Date | null;
  @ApiPropertyOptional({ type: String, isArray: true }) inputRefs?: string[];
  @ApiPropertyOptional({ type: String, isArray: true }) dependsOn?: string[];
}
export class TransitionDto {
  @ApiProperty({ enum: TASK_EVENTS }) event!: string;
  @ApiPropertyOptional({ enum: TASK_FAILURES, description: 'Bắt buộc với fail' }) reason?: string;
  @ApiPropertyOptional({ description: 'Chỉ với approve / request_changes / reject (API-06)' })
  feedback?: string;
  @ApiPropertyOptional({ type: () => ReviewCommentDto, isArray: true })
  comments?: ReviewCommentDto[];
}
export class TaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty({ enum: PHASE_CODES }) phase!: string;
  @ApiProperty() title!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ enum: AGENT_ROLES }) agentRole!: string;
  @ApiProperty() skill!: string;
  @ApiProperty({ enum: TASK_STATES }) status!: string;
  @ApiProperty({ enum: PRIORITIES }) priority!: string;
  @ApiProperty({ type: String, isArray: true }) inputRefs!: unknown;
  @ApiProperty({ type: Date, nullable: true }) dueDate!: Date | null;
  @ApiProperty() attempt!: number;
  @ApiProperty({ enum: TASK_FAILURES, nullable: true }) lastFailure!: string | null;
  @ApiProperty({ type: String, isArray: true }) dependsOn!: string[];
  @ApiProperty({ enum: TASK_EVENTS, isArray: true, description: 'Sự kiện người gọi bắn được ngay' })
  allowedEvents!: string[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

class ReviewAnchorDto {
  @ApiPropertyOptional({ description: 'Một dòng (từ 1)' }) line?: number;
  @ApiPropertyOptional({ description: 'Khoảng dòng: from ≤ to' }) from?: number;
  @ApiPropertyOptional() to?: number;
  @ApiPropertyOptional({ description: 'Vùng trên mock, đơn vị %: { x, y, w, h }' })
  region?: { x: number; y: number; w: number; h: number };
  @ApiPropertyOptional({ description: 'Đoạn trích (≤ 500 ký tự)' }) quote?: string;
}
export class ReviewCommentDto {
  @ApiPropertyOptional({ description: 'Artifact cùng dự án' }) artifactId?: string;
  @ApiPropertyOptional({ type: ReviewAnchorDto }) anchor?: ReviewAnchorDto;
  @ApiProperty() body!: string;
}
export class ReviewDecisionDto {
  @ApiPropertyOptional({
    description: 'Bắt buộc với reject; request-changes cần feedback hoặc comment',
  })
  feedback?: string;
  @ApiPropertyOptional({ type: ReviewCommentDto, isArray: true }) comments?: ReviewCommentDto[];
}

export class StartPhaseDto {
  @ApiProperty() projectId!: string;
  @ApiProperty({ example: 'P0', description: 'Phase hiện tại của dự án' }) phase!: string;
  @ApiProperty({ type: String, isArray: true, description: 'Task vừa vào hàng đợi' })
  queued!: string[];
  @ApiProperty({
    type: String,
    isArray: true,
    description: 'Task chưa vào hàng đợi: chờ phụ thuộc hoặc hết ngân sách',
  })
  waiting!: string[];
}
