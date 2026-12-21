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
