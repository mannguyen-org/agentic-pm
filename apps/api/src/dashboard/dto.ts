import { ApiProperty } from '@nestjs/swagger';
import { InboxDto } from '../reviews/dto.js';

class PendingDto {
  @ApiProperty({ description: 'tasks + gates' }) total!: number;
  @ApiProperty({ description: 'Task awaiting_review' }) tasks!: number;
  @ApiProperty({ description: 'Gate open của phase awaiting_gate' }) gates!: number;
}
class RunsTodayDto {
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'exit success' }) succeeded!: number;
  @ApiProperty({ description: 'failed, timeout, budget_exceeded' }) failed!: number;
  @ApiProperty({ description: 'Chưa kết thúc (ended_at null)' }) running!: number;
  @ApiProperty() cancelled!: number;
}
class CostDto {
  @ApiProperty({ description: 'USD, run bắt đầu hôm nay (giờ VN)' }) today!: number;
  @ApiProperty({ description: 'USD, từ đầu tháng (giờ VN)' }) month!: number;
}
class KpisDto {
  @ApiProperty({ description: 'Dự án status active' }) activeProjects!: number;
  @ApiProperty({ description: 'Dự án chưa xong còn câu hỏi blocking chưa trả lời' })
  waitingOnCustomer!: number;
  @ApiProperty({ type: PendingDto }) pending!: PendingDto;
  @ApiProperty({ type: RunsTodayDto }) runsToday!: RunsTodayDto;
  @ApiProperty({ type: CostDto }) cost!: CostDto;
}
export class DashboardProjectDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) customer!: string | null;
  @ApiProperty({ enum: ['active', 'paused'] }) status!: string;
  @ApiProperty({ example: 'P3' }) currentPhase!: string;
  @ApiProperty({ minimum: 0, maximum: 100 }) progress!: number;
  @ApiProperty() pendingTasks!: number;
  @ApiProperty() pendingGates!: number;
  @ApiProperty() openBlockingQuestions!: number;
}
export class ScheduleItemDto {
  @ApiProperty({ example: '08:00' }) time!: string;
  @ApiProperty({ enum: ['daily-run', 'rework-run', 'daily-report', 'nightly-scan'] }) job!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ required: false, description: 'Chạy rạng sáng hôm sau' }) nextDay?: boolean;
  @ApiProperty({ enum: ['upcoming', 'running', 'done', 'passed'] }) state!: string;
  @ApiProperty({ type: Number, nullable: true }) runs!: number | null;
  @ApiProperty({
    type: () => ScheduleExecutionDto,
    nullable: true,
    description: 'SCH-01: lần chạy gần nhất hôm nay (job_execution); null nếu chưa chạy',
  })
  execution!: ScheduleExecutionDto | null;
}
export class ScheduleExecutionDto {
  @ApiProperty({ enum: ['running', 'success', 'failed', 'skipped'] }) status!: string;
  @ApiProperty() startedAt!: Date;
  @ApiProperty({ enum: ['cron', 'manual'] }) trigger!: string;
}
export class DashboardDto {
  @ApiProperty() generatedAt!: Date;
  @ApiProperty({ example: '2027-01-10', description: 'Ngày theo giờ Việt Nam' }) date!: string;
  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' }) timeZone!: string;
  @ApiProperty({ type: KpisDto }) kpis!: KpisDto;
  @ApiProperty({ type: DashboardProjectDto, isArray: true }) projects!: DashboardProjectDto[];
  @ApiProperty({ type: InboxDto, description: 'Tối đa 5 task + 5 gate, cùng thứ tự Review Inbox' })
  inbox!: InboxDto;
  @ApiProperty({ type: ScheduleItemDto, isArray: true }) schedule!: ScheduleItemDto[];
}
