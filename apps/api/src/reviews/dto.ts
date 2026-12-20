import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const inboxQuery = z.object({ status: z.enum(['pending']).optional() }).strict();

class ReviewCommentViewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) artifactId!: string | null;
  @ApiPropertyOptional({ nullable: true, description: '{ path, version }' })
  artifact!: { path: string; version: number } | null;
  @ApiPropertyOptional({ nullable: true, description: '{line} | {from,to} | {region}' })
  anchor!: unknown;
  @ApiProperty() body!: string;
}
export class ReviewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['approve', 'changes', 'reject'] }) decision!: string;
  @ApiProperty() reviewer!: string;
  @ApiProperty({ type: String, nullable: true }) feedback!: string | null;
  @ApiProperty() decidedAt!: Date;
  @ApiProperty({ type: ReviewCommentViewDto, isArray: true }) comments!: ReviewCommentViewDto[];
}
export class FeedbackDto {
  @ApiProperty({ description: 'Markdown cho lớp 5 của prompt; rỗng nếu chưa có vòng nào' })
  markdown!: string;
  @ApiProperty({ type: ReviewDto, isArray: true }) reviews!: ReviewDto[];
}
export class InboxTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty() projectCode!: string;
  @ApiProperty() phase!: string;
  @ApiProperty() agentRole!: string;
  @ApiProperty() skill!: string;
  @ApiProperty() priority!: string;
  @ApiProperty() attempt!: number;
  @ApiProperty() waitingSince!: Date;
}
export class InboxGateDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty() projectCode!: string;
  @ApiProperty() phase!: string;
}
export class InboxDto {
  @ApiProperty({ type: InboxTaskDto, isArray: true }) tasks!: InboxTaskDto[];
  @ApiProperty({ type: InboxGateDto, isArray: true }) gates!: InboxGateDto[];
}
