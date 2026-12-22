import { ApiProperty } from '@nestjs/swagger';

/** UI-04: một artifact (bản mới nhất của một đường dẫn) cho tab Artifacts. */
export class ArtifactSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'docs/01-kickoff/prd.md' }) path!: string;
  @ApiProperty({ enum: ['doc', 'diagram', 'mock', 'report', 'test'] }) type!: string;
  @ApiProperty({ description: 'Version của bản mới nhất' }) version!: number;
  @ApiProperty({ description: 'Số version đã có của đường dẫn này' }) versions!: number;
  @ApiProperty() approved!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({
    enum: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'],
    nullable: true,
    type: String,
    description: 'Phase của task sinh ra bản mới nhất; null khi không gắn run',
  })
  phase!: string | null;
  @ApiProperty({ type: String, nullable: true }) taskId!: string | null;
  @ApiProperty({ type: String, nullable: true }) taskTitle!: string | null;
}

export const ARTIFACT_CONTENT_MAX_BYTES = 1024 * 1024;

export class ArtifactContentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'docs/01-kickoff/prd.md' }) path!: string;
  @ApiProperty({ enum: ['doc', 'diagram', 'mock', 'report', 'test'] }) type!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Số byte; null khi chưa có trong kho' })
  size!: number | null;
  @ApiProperty({ type: String, nullable: true, description: 'Nội dung UTF-8 (≤ 1 MB)' })
  content!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['missing', 'too_large', 'binary'],
    description: 'Lý do không có content',
  })
  unavailable!: 'missing' | 'too_large' | 'binary' | null;
}
