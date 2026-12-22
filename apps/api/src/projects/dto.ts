import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const PROJECT_CODE_RE = /^[A-Z][A-Z0-9-]{1,31}$/;
const jsonObject = z.record(z.string(), z.unknown());

export const createProjectSchema = z
  .object({
    code: z.string().regex(PROJECT_CODE_RE, 'chữ IN HOA, số, dấu -, 2–32 ký tự, bắt đầu bằng chữ'),
    name: z.string().trim().min(1).max(200),
    customerId: z.uuid().optional(),
    customer: z
      .object({
        name: z.string().trim().min(1).max(200),
        contactEmail: z.email().max(254).optional(),
        note: z.string().max(2000).optional(),
      })
      .optional(),
    tokenBudget: z.number().int().positive().nullable().optional(),
    techStack: jsonObject.optional(),
    /** GH-03: tạo repo GitHub từ template ngay khi tạo dự án. */
    bootstrapRepo: z.boolean().default(true),
    /** UI-03: false = task P0 giữ draft tới khi gọi POST /projects/:id/start (đợi tải file). */
    startFirstPhase: z.boolean().default(true),
  })
  .refine((v) => !(v.customerId && v.customer), {
    message: 'chỉ dùng customerId hoặc customer, không dùng cả hai',
    path: ['customer'],
  });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    status: z.enum(['active', 'paused', 'done']).optional(),
    tokenBudget: z.number().int().positive().nullable().optional(),
    techStack: jsonObject.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'không có trường nào để cập nhật' });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const listProjectsQuery = z.object({
  status: z.enum(['active', 'paused', 'done']).optional(),
});

// ---- Swagger ----
class CustomerInputDto {
  @ApiProperty({ example: 'ACME' }) name!: string;
  @ApiPropertyOptional({ example: 'contact@acme.io' }) contactEmail?: string;
  @ApiPropertyOptional() note?: string;
}

export class CreateProjectDto {
  @ApiProperty({ example: 'ACME-CRM', pattern: PROJECT_CODE_RE.source }) code!: string;
  @ApiProperty({ example: 'CRM cho ACME' }) name!: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Khách có sẵn' }) customerId?: string;
  @ApiPropertyOptional({ type: CustomerInputDto, description: 'Tạo khách mới kèm dự án' })
  customer?: CustomerInputDto;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'null = không giới hạn' })
  tokenBudget?: number | null;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true, example: { web: 'nextjs' } })
  techStack?: Record<string, unknown>;
  @ApiPropertyOptional({
    default: true,
    description: 'Tạo repo GitHub từ template ngay khi tạo dự án (GH-03)',
  })
  bootstrapRepo?: boolean;
  @ApiPropertyOptional({
    default: true,
    description:
      'false: task P0 giữ draft tới khi gọi POST /projects/:id/start (Wizard tải file yêu cầu trước)',
  })
  startFirstPhase?: boolean;
}

export class UpdateProjectDto {
  @ApiPropertyOptional() name?: string;
  @ApiPropertyOptional({ enum: ['active', 'paused', 'done'] }) status?: string;
  @ApiPropertyOptional({ type: Number, nullable: true }) tokenBudget?: number | null;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  techStack?: Record<string, unknown>;
}

class CustomerRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class ChecklistItemDto {
  @ApiProperty({ example: 'no_blocking_questions' }) key!: string;
  @ApiProperty() item!: string;
  @ApiProperty() checked!: boolean;
  @ApiProperty({ description: 'true = hệ thống tự tick theo số liệu đo được' }) auto!: boolean;
}

class GateDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'] }) code!: string;
  @ApiProperty({ example: 'Yêu cầu' }) name!: string;
  @ApiProperty({ enum: ['open', 'approved', 'rejected'] }) status!: string;
  @ApiProperty({ type: ChecklistItemDto, isArray: true }) checklist!: ChecklistItemDto[];
  @ApiProperty({ type: Date, nullable: true }) decidedAt!: Date | null;
}

class PhaseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'] }) code!: string;
  @ApiProperty({ enum: ['pending', 'active', 'awaiting_gate', 'approved'] }) status!: string;
  @ApiProperty({ type: Date, nullable: true }) startedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) approvedAt!: Date | null;
  @ApiProperty({ type: GateDto, nullable: true }) gate!: GateDto | null;
}

export class ProjectSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['active', 'paused', 'done'] }) status!: string;
  @ApiProperty({ enum: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'] }) currentPhase!: string;
  @ApiProperty({ type: CustomerRefDto, nullable: true }) customer!: CustomerRefDto | null;
  @ApiProperty({ description: 'Câu hỏi blocking chưa trả lời' }) openBlockingQuestions!: number;
  @ApiProperty() createdAt!: Date;
}

export class ProjectListItemDto extends ProjectSummaryDto {
  @ApiProperty({ minimum: 0, maximum: 100, description: 'Tiến độ % (như Dashboard)' })
  progress!: number;
  @ApiProperty({ description: 'Gate đang chờ PM duyệt' }) pendingGates!: number;
  @ApiProperty({ description: 'Task đang chờ PM duyệt (awaiting_review)' }) pendingReviews!: number;
  @ApiProperty({ description: 'Tổng chi phí các run agent (USD)' }) costUsd!: number;
}

export class ProjectDetailDto extends ProjectSummaryDto {
  @ApiProperty({ type: Number, nullable: true }) tokenBudget!: number | null;
  @ApiProperty({ type: 'object', additionalProperties: true }) techStack!: unknown;
  @ApiProperty({ type: String, nullable: true }) repoUrl!: string | null;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty({ type: PhaseDto, isArray: true }) phases!: PhaseDto[];
}

export class RepoBootstrapDto {
  @ApiProperty({
    enum: ['created', 'adopted', 'exists', 'failed', 'skipped'],
    description:
      'created: vừa tạo; adopted: nhận lại repo đã sinh từ template; exists: dự án đã có repo; failed: GitHub lỗi, gọi lại POST /projects/:id/repo; skipped: không tạo',
  })
  status!: string;
  @ApiProperty({
    type: String,
    isArray: true,
    description: 'Vd. gói Free không đặt được branch protection',
  })
  warnings!: string[];
  @ApiProperty({ type: String, nullable: true }) error!: string | null;
}

export class ProjectWithRepoDto extends ProjectDetailDto {
  @ApiProperty({ type: RepoBootstrapDto }) repoBootstrap!: RepoBootstrapDto;
}
