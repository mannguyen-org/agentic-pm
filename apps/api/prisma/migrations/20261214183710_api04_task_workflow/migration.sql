-- AlterTable
ALTER TABLE "task" ADD COLUMN     "last_failure" "RunExitStatus";

-- CreateTable
CREATE TABLE "domain_event" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "project_id" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "actor" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "domain_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "domain_event_aggregate_id_idx" ON "domain_event"("aggregate_id");

-- CreateIndex
CREATE INDEX "domain_event_project_id_created_at_idx" ON "domain_event"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "domain_event_published_at_created_at_idx" ON "domain_event"("published_at", "created_at");


-- Lý do thất bại của task chỉ nhận các giá trị của một lần chạy lỗi.
ALTER TABLE "task" ADD CONSTRAINT "task_last_failure_check"
  CHECK ("last_failure" IS NULL OR "last_failure" IN ('failed', 'timeout', 'budget_exceeded'));
