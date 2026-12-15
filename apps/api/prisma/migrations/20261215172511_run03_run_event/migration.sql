-- AlterTable
ALTER TABLE "agent_run" ADD COLUMN     "cancel_requested_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "run_event" (
    "run_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "run_event_pkey" PRIMARY KEY ("run_id","seq")
);

-- AddForeignKey
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RUN-03: loại event theo RUN_EVENT_KINDS (packages/shared/src/run-events.ts).
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_kind_check"
  CHECK ("kind" IN ('init', 'text', 'tool_use', 'tool_result', 'result', 'error', 'info'));
ALTER TABLE "run_event" ADD CONSTRAINT "run_event_seq_check" CHECK ("seq" >= 0);

-- RUN-03: PM huỷ run → task fail(cancelled), không retry tự động.
ALTER TABLE "task" DROP CONSTRAINT "task_last_failure_check";
ALTER TABLE "task" ADD CONSTRAINT "task_last_failure_check"
  CHECK ("last_failure" IS NULL OR "last_failure" IN ('failed', 'timeout', 'budget_exceeded', 'cancelled'));

-- RUN-03: audit của run (run.open, run.cancel, run.finish) tự gắn dự án.
CREATE OR REPLACE FUNCTION "audit_log_project_of"(p_entity TEXT, p_entity_id TEXT) RETURNS UUID
LANGUAGE plpgsql STABLE AS $$
DECLARE
  eid UUID;
BEGIN
  BEGIN
    eid := p_entity_id::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
  END;
  RETURN CASE p_entity
    WHEN 'project' THEN (SELECT "id" FROM "project" WHERE "id" = eid)
    WHEN 'phase' THEN (SELECT "project_id" FROM "phase" WHERE "id" = eid)
    WHEN 'task' THEN (
      SELECT ph."project_id" FROM "task" t JOIN "phase" ph ON ph."id" = t."phase_id"
      WHERE t."id" = eid)
    WHEN 'gate' THEN (
      SELECT ph."project_id" FROM "gate" g JOIN "phase" ph ON ph."id" = g."phase_id"
      WHERE g."id" = eid)
    WHEN 'question' THEN (SELECT "project_id" FROM "question" WHERE "id" = eid)
    WHEN 'requirement_file' THEN (SELECT "project_id" FROM "requirement_file" WHERE "id" = eid)
    WHEN 'artifact' THEN (SELECT "project_id" FROM "artifact" WHERE "id" = eid)
    WHEN 'agent_run' THEN (
      SELECT ph."project_id" FROM "agent_run" r
      JOIN "task" t ON t."id" = r."task_id"
      JOIN "phase" ph ON ph."id" = t."phase_id"
      WHERE r."id" = eid)
    ELSE NULL
  END;
END;
$$;
