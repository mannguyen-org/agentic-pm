import { Injectable, Logger } from '@nestjs/common';
import type { TaskEvent, TaskState } from '@agentic-pm/shared';

export interface TaskTransitioned {
  taskId: string;
  event: TaskEvent;
  to: TaskState;
}

type Listener = (e: TaskTransitioned) => Promise<void>;

/**
 * Báo cho module khác (queue, RUN-01) sau khi một transition của task đã commit.
 * Lỗi của listener chỉ ghi log, không làm hỏng response của transition.
 */
@Injectable()
export class TaskHooks {
  private readonly logger = new Logger('TaskHooks');
  private readonly listeners: Listener[] = [];

  on(listener: Listener): void {
    this.listeners.push(listener);
  }

  async emit(e: TaskTransitioned): Promise<void> {
    for (const l of this.listeners) {
      try {
        await l(e);
      } catch (err) {
        this.logger.error(`listener lỗi sau ${e.event} của task ${e.taskId}: ${String(err)}`);
      }
    }
  }
}
