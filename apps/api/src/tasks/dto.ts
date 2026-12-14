import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AGENT_ROLES,
  PHASE_CODES,
  TASK_EVENTS,
  TASK_FAILURES,
  TASK_STATES,
  type TaskEvent,
} from '@agentic-pm/shared';
import { z } from 'zod';

const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;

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

const OTHER_EVENTS = TASK_EVENTS.filter((e) => e !== 'fail') as [
  Exclude<TaskEvent, 'fail'>,
  ...Exclude<TaskEvent, 'fail'>[],
];
export const transitionSchema = z.discriminatedUnion('event', [
  /** fail bắt buộc kèm lý do (lưu vào task.last_failure). */
  z.object({ event: z.literal('fail'), reason: z.enum(TASK_FAILURES) }),
  z.object({ event: z.enum(OTHER_EVENTS) }),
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
