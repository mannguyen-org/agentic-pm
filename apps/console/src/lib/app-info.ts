import { TASK_STATES } from '@agentic-pm/shared';

export const APP_NAME = 'Agentic PM Studio';

export function taskStateCount(): number {
  return TASK_STATES.length;
}
