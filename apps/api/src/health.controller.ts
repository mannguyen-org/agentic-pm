import { Controller, Get } from '@nestjs/common';
import { TASK_STATES } from '@agentic-pm/shared';

export interface HealthStatus {
  status: 'ok';
  taskStates: number;
}

/** Khung API (INF-02). Module thật làm từ API-01. */
@Controller('health')
export class HealthController {
  @Get()
  check(): HealthStatus {
    return { status: 'ok', taskStates: TASK_STATES.length };
  }
}
