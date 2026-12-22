-- CreateEnum
CREATE TYPE "JobExecutionStatus" AS ENUM ('running', 'success', 'failed', 'skipped');

-- CreateTable
CREATE TABLE "job_execution" (
    "id" UUID NOT NULL,
    "job" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "triggered_by" TEXT NOT NULL,
    "status" "JobExecutionStatus" NOT NULL DEFAULT 'running',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "result" JSONB,
    "error" TEXT,

    CONSTRAINT "job_execution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_execution_job_started_at_idx" ON "job_execution"("job", "started_at");

-- CreateIndex
CREATE INDEX "job_execution_started_at_idx" ON "job_execution"("started_at");

-- SCH-01: mỗi job chỉ một lần chạy dở (running) cùng lúc: chặn chạy chồng giữa cron và Run now.
CREATE UNIQUE INDEX "job_execution_one_running" ON "job_execution"("job") WHERE "status" = 'running';
