import { AGENT_ROLES, PHASE_CODES, TASK_STATES } from '@agentic-pm/shared';
import { ApiProperty } from '@nestjs/swagger';
import { GateDetailDto } from '../gates/dto.js';
import { PRIORITIES } from '../tasks/dto.js';
import { ReviewDto } from './dto.js';

class ReviewTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ enum: TASK_STATES }) status!: string;
  @ApiProperty({ enum: AGENT_ROLES }) agentRole!: string;
  @ApiProperty() skill!: string;
  @ApiProperty({ enum: PRIORITIES }) priority!: string;
  @ApiProperty() attempt!: number;
  @ApiProperty({ enum: PHASE_CODES }) phase!: string;
  @ApiProperty() updatedAt!: Date;
}

class ReviewProjectDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['active', 'paused', 'done'] }) status!: string;
}

class ReviewRunDto {
  @ApiProperty() id!: string;
  @ApiProperty() model!: string;
  @ApiProperty({ type: String, nullable: true }) summary!: string | null;
  @ApiProperty() tokensIn!: number;
  @ApiProperty() tokensOut!: number;
  @ApiProperty({ description: 'USD' }) costUsd!: number;
  @ApiProperty({ type: String, nullable: true }) prUrl!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'skill@version' })
  skillVersion!: string | null;
  @ApiProperty() startedAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) endedAt!: Date | null;
}

class ReviewArtifactDto {
  @ApiProperty() id!: string;
  @ApiProperty() path!: string;
  @ApiProperty({ enum: ['doc', 'diagram', 'mock', 'report', 'test'] }) type!: string;
  @ApiProperty() version!: number;
  @ApiProperty() approved!: boolean;
}

export class ReviewViewDto {
  @ApiProperty({ type: ReviewTaskDto }) task!: ReviewTaskDto;
  @ApiProperty({ type: ReviewProjectDto }) project!: ReviewProjectDto;
  @ApiProperty({ type: ReviewRunDto, nullable: true, description: 'Run mới nhất' })
  run!: ReviewRunDto | null;
  @ApiProperty({ type: ReviewArtifactDto, isArray: true, description: 'Bản mới nhất mỗi path' })
  artifacts!: ReviewArtifactDto[];
  @ApiProperty({ type: GateDetailDto, nullable: true, description: 'Gate của phase chứa task' })
  gate!: GateDetailDto | null;
  @ApiProperty({ type: ReviewDto, isArray: true }) reviews!: ReviewDto[];
}

class DiffFileDto {
  @ApiProperty() path!: string;
  @ApiProperty({ example: 'modified' }) status!: string;
  @ApiProperty() additions!: number;
  @ApiProperty() deletions!: number;
  @ApiProperty({ type: String, nullable: true, description: 'null: nhị phân hoặc quá lớn' })
  patch!: string | null;
}

export class TaskDiffDto {
  @ApiProperty({ type: String, nullable: true }) prUrl!: string | null;
  @ApiProperty({ type: DiffFileDto, isArray: true }) files!: DiffFileDto[];
  @ApiProperty({ description: 'PR quá nhiều file, chỉ trả 300 file đầu' }) truncated!: boolean;
}
