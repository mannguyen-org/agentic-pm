import { ApiProperty } from '@nestjs/swagger';

export class PilotFirstPassDto {
  @ApiProperty({ description: 'Số task đã có ít nhất một quyết định của PM' }) decided!: number;
  @ApiProperty({ description: 'Số task được duyệt ngay ở quyết định đầu tiên' }) firstTime!: number;
  @ApiProperty({ type: Number, nullable: true, description: '0–1; null = chưa có quyết định' })
  rate!: number | null;
  @ApiProperty({ type: Boolean, nullable: true, description: 'rate ≥ 0,6' })
  meetsTarget!: boolean | null;
}

export class PilotReviewWaitDto {
  @ApiProperty({ description: 'Số lần chờ duyệt đã có quyết định' }) decided!: number;
  @ApiProperty({ type: Number, nullable: true }) medianHours!: number | null;
  @ApiProperty({ type: Number, nullable: true }) maxHours!: number | null;
  @ApiProperty({ description: 'Số lần chờ quá 12 giờ' }) overTarget!: number;
  @ApiProperty({ description: 'Số task đang chờ duyệt' }) pending!: number;
  @ApiProperty({ type: Number, nullable: true }) oldestPendingHours!: number | null;
  @ApiProperty({ type: Boolean, nullable: true, description: 'trung vị < 12 giờ' })
  meetsTarget!: boolean | null;
}

export class PilotPhaseCostDto {
  @ApiProperty({ description: 'P0…P7, "?" nếu không rõ' }) phase!: string;
  @ApiProperty() usd!: number;
  @ApiProperty() runs!: number;
}

export class PilotCostDto {
  @ApiProperty() totalUsd!: number;
  @ApiProperty() runs!: number;
  @ApiProperty({ description: 'Run kết thúc không thành công' }) failedRuns!: number;
  @ApiProperty({ type: [PilotPhaseCostDto] }) byPhase!: PilotPhaseCostDto[];
}

/** QA-02: KPI pilot theo design §15.1. */
export class ProjectMetricsDto {
  @ApiProperty({ type: PilotFirstPassDto }) firstPass!: PilotFirstPassDto;
  @ApiProperty({ type: PilotReviewWaitDto }) reviewWait!: PilotReviewWaitDto;
  @ApiProperty({ type: PilotCostDto }) cost!: PilotCostDto;
}
