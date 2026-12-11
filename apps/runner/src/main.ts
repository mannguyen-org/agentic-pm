import { TASK_STATES } from '@agentic-pm/shared';

/** Khung runner (INF-02). Worker BullMQ làm ở RUN-02. */
export function describeRunner(): string {
  return `agentic-pm runner skeleton (${TASK_STATES.length} task states)`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(describeRunner());
}
