import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from './upload-policy.js';

export const createUploadSchema = z.object({
  filename: z.string().min(1).max(1000),
  contentType: z.string().min(1).max(200),
  size: z.number().int(),
});

export class CreateUploadDto {
  @ApiProperty({ example: 'Yêu cầu đợt 1.pdf' }) filename!: string;
  @ApiProperty({ enum: Object.keys(ALLOWED_UPLOAD_TYPES) }) contentType!: string;
  @ApiProperty({ maximum: MAX_UPLOAD_BYTES, description: 'Byte' }) size!: number;
}

export class RequirementFileDto {
  @ApiProperty() id!: string;
  @ApiProperty() projectId!: string;
  @ApiProperty() filename!: string;
  @ApiProperty() contentType!: string;
  @ApiProperty() size!: number;
  @ApiProperty({ type: String, nullable: true }) sha256!: string | null;
  @ApiProperty({ enum: ['pending', 'uploaded'] }) status!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) uploadedAt!: Date | null;
}

class UploadInstructionDto {
  @ApiProperty({ description: 'Presigned URL, hết hạn sau 15 phút' }) url!: string;
  @ApiProperty({ enum: ['PUT'] }) method!: 'PUT';
  @ApiProperty({ example: { 'Content-Type': 'application/pdf' } }) headers!: Record<string, string>;
  @ApiProperty() expiresAt!: Date;
}

export class CreatedUploadDto {
  @ApiProperty({ type: RequirementFileDto }) file!: RequirementFileDto;
  @ApiProperty({ type: UploadInstructionDto }) upload!: UploadInstructionDto;
}

export class DownloadDto {
  @ApiProperty() url!: string;
  @ApiProperty() expiresAt!: Date;
}
