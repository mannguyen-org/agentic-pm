import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';

export const createQuestionSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  blocking: z.boolean().optional(),
});
export const updateQuestionSchema = z
  .object({
    text: z.string().trim().min(1).max(5000).optional(),
    blocking: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'không có trường nào để cập nhật' });
export const answerQuestionSchema = z.object({ answer: z.string().trim().min(1).max(20000) });
export const listQuestionsQuery = z.object({
  status: z.enum(['open', 'sent', 'answered']).optional(),
  blocking: z.enum(['true', 'false']).optional(),
});

export class CreateQuestionDto {
  @ApiProperty({ example: 'Có cần đăng nhập SSO không?' }) text!: string;
  @ApiPropertyOptional({ default: false, description: 'Chặn G1 cho tới khi trả lời' })
  blocking?: boolean;
}
export class UpdateQuestionDto {
  @ApiPropertyOptional() text?: string;
  @ApiPropertyOptional() blocking?: boolean;
}
export class AnswerQuestionDto {
  @ApiProperty({ example: 'Có, dùng Google Workspace' }) answer!: string;
}
export class QuestionDto {
  @ApiProperty() id!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty() text!: string;
  @ApiProperty() blocking!: boolean;
  @ApiProperty({ enum: ['open', 'sent', 'answered'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) answer!: string | null;
  @ApiProperty({ type: Date, nullable: true }) answeredAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}
