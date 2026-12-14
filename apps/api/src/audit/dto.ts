import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

/** Bộ lọc tra cứu audit theo dự án (API-07). */
export const auditQuery = z
  .object({
    /** Tiền tố: `gate.` lấy mọi quyết định gate, `gate.approve` chỉ lấy approve. */
    action: z.string().trim().min(1).max(100).optional(),
    actor: z.string().trim().min(1).max(200).optional(),
    entity: z.string().trim().min(1).max(50).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    /** id của dòng cuối trang trước (UUID v7 tăng theo thời gian). */
    cursor: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type AuditQuery = z.infer<typeof auditQuery>;

export class AuditEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'pm:pm@example.com' }) actor!: string;
  @ApiProperty({ example: 'gate.approve' }) action!: string;
  @ApiProperty({ example: 'gate' }) entity!: string;
  @ApiProperty({ type: String, nullable: true }) entityId!: string | null;
  @ApiProperty({ type: String, nullable: true }) projectId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'CF-Connecting-IP (ADR-003)' })
  ip!: string | null;
  @ApiProperty({ type: String, nullable: true }) requestId!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true }) payload!: Record<string, unknown>;
  @ApiProperty() createdAt!: Date;
}

export class AuditPageDto {
  @ApiProperty({ type: AuditEntryDto, isArray: true }) items!: AuditEntryDto[];
  @ApiProperty({ type: String, nullable: true, description: 'Truyền vào cursor để lấy trang sau' })
  nextCursor!: string | null;
}
