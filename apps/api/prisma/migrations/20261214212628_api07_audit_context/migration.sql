-- AlterTable
ALTER TABLE "audit_log" ADD COLUMN     "ip" TEXT,
ADD COLUMN     "project_id" UUID,
ADD COLUMN     "request_id" TEXT;

-- CreateIndex
CREATE INDEX "audit_log_project_id_created_at_idx" ON "audit_log"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_request_id_idx" ON "audit_log"("request_id");

-- API-07: gắn dự án cho dòng audit theo entity (khi người ghi không truyền project_id).
-- entity_id không phải UUID hoặc entity không thuộc dự án nào (customer, auth...) → NULL.
CREATE FUNCTION "audit_log_project_of"(p_entity TEXT, p_entity_id TEXT) RETURNS UUID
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
    ELSE NULL
  END;
END;
$$;

CREATE FUNCTION "audit_log_fill_project"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."project_id" IS NULL AND NEW."entity_id" IS NOT NULL THEN
    NEW."project_id" := "audit_log_project_of"(NEW."entity", NEW."entity_id");
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "audit_log_fill_project"
  BEFORE INSERT ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_fill_project"();

-- Backfill dòng cũ: chỉ điền cột mới thêm (project_id), không đổi nội dung đã ghi. Tắt tạm
-- trigger chặn UPDATE trong đúng transaction của migration này rồi bật lại ngay.
ALTER TABLE "audit_log" DISABLE TRIGGER "audit_log_no_update_delete";
UPDATE "audit_log" SET "project_id" = "audit_log_project_of"("entity", "entity_id")
  WHERE "project_id" IS NULL AND "entity_id" IS NOT NULL;
ALTER TABLE "audit_log" ENABLE TRIGGER "audit_log_no_update_delete";
