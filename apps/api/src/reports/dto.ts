import { ApiProperty } from '@nestjs/swagger';
import { PHASE_CODES } from '@agentic-pm/shared';

export class ReportTotalsDto {
  @ApiProperty() active_projects!: number;
  @ApiProperty() pending_reviews!: number;
  @ApiProperty() runs!: number;
  @ApiProperty() failed_runs!: number;
  @ApiProperty() cost_today_usd!: number;
  @ApiProperty() cost_month_usd!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'MONTHLY_BUDGET_USD; null = chưa đặt' })
  budget_month_usd!: number | null;
}

export class ReportPendingReviewDto {
  @ApiProperty({ enum: ['task', 'gate'] }) type!: 'task' | 'gate';
  @ApiProperty({ description: 'Tên task hoặc mã gate' }) ref!: string;
  @ApiProperty({ description: 'Link mở trên PM Console' }) url!: string;
}

export class ReportProjectDto {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['red', 'yellow', 'green', 'white'] }) health!: string;
  @ApiProperty({ enum: PHASE_CODES }) phase!: string;
  @ApiProperty() progress!: number;
  @ApiProperty({ type: [String] }) done_today!: string[];
  @ApiProperty({ type: [String] }) running!: string[];
  @ApiProperty({ type: [ReportPendingReviewDto] }) pending_review!: ReportPendingReviewDto[];
  @ApiProperty({ type: [String] }) blockers!: string[];
  @ApiProperty() cost_today_usd!: number;
}

/** JSON theo mẫu §13.1 của thiết kế (snake_case), kèm `text` soạn sẵn cho Telegram. */
export class DailyReportDto {
  @ApiProperty({ example: '2026-12-01', description: 'Ngày theo giờ Việt Nam' }) date!: string;
  @ApiProperty({ type: ReportTotalsDto }) totals!: ReportTotalsDto;
  @ApiProperty({ type: [ReportProjectDto] }) projects!: ReportProjectDto[];
  @ApiProperty({ description: 'Link Review Inbox' }) console_url!: string;
  @ApiProperty({ description: 'Tin Telegram soạn sẵn (≤ 3900 ký tự), Hermes gửi nguyên văn' })
  text!: string;
}
