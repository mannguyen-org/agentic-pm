-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('active', 'paused', 'done');

-- CreateEnum
CREATE TYPE "PhaseCode" AS ENUM ('P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7');

-- CreateEnum
CREATE TYPE "PhaseStatus" AS ENUM ('pending', 'active', 'awaiting_gate', 'approved');

-- CreateEnum
CREATE TYPE "GateCode" AS ENUM ('G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7');

-- CreateEnum
CREATE TYPE "GateStatus" AS ENUM ('open', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('draft', 'queued', 'running', 'awaiting_review', 'changes_requested', 'approved', 'rejected', 'failed', 'blocked');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('critical', 'high', 'medium', 'low');

-- CreateEnum
CREATE TYPE "AgentRole" AS ENUM ('analyst', 'ba', 'architect', 'designer', 'developer', 'reviewer', 'tester', 'security', 'sre', 'release', 'reporter');

-- CreateEnum
CREATE TYPE "RunExitStatus" AS ENUM ('success', 'failed', 'timeout', 'cancelled', 'budget_exceeded');

-- CreateEnum
CREATE TYPE "ArtifactType" AS ENUM ('doc', 'diagram', 'mock', 'report', 'test');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('approve', 'changes', 'reject');

-- CreateEnum
CREATE TYPE "QuestionStatus" AS ENUM ('open', 'sent', 'answered');

-- CreateEnum
CREATE TYPE "DeploymentEnv" AS ENUM ('preview', 'staging', 'production');

-- CreateEnum
CREATE TYPE "DeploymentStatus" AS ENUM ('queued', 'in_progress', 'finished', 'failed', 'cancelled', 'rolled_back');

-- CreateTable
CREATE TABLE "customer" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "contact_email" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "customer_id" UUID,
    "status" "ProjectStatus" NOT NULL DEFAULT 'active',
    "current_phase" "PhaseCode" NOT NULL DEFAULT 'P0',
    "repo_url" TEXT,
    "coolify_project_uuid" TEXT,
    "token_budget" INTEGER,
    "tech_stack" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phase" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "code" "PhaseCode" NOT NULL,
    "status" "PhaseStatus" NOT NULL DEFAULT 'pending',
    "started_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gate" (
    "id" UUID NOT NULL,
    "phase_id" UUID NOT NULL,
    "code" "GateCode" NOT NULL,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "status" "GateStatus" NOT NULL DEFAULT 'open',
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task" (
    "id" UUID NOT NULL,
    "phase_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "agent_role" "AgentRole" NOT NULL,
    "skill" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'draft',
    "priority" "Priority" NOT NULL DEFAULT 'medium',
    "input_refs" JSONB NOT NULL DEFAULT '[]',
    "due_date" TIMESTAMPTZ(3),
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_dependency" (
    "task_id" UUID NOT NULL,
    "depends_on_id" UUID NOT NULL,

    CONSTRAINT "task_dependency_pkey" PRIMARY KEY ("task_id","depends_on_id")
);

-- CreateTable
CREATE TABLE "agent_run" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "agent_profile_id" UUID NOT NULL,
    "skill_version_id" UUID,
    "model" TEXT NOT NULL,
    "git_branch" TEXT,
    "pr_url" TEXT,
    "tokens_in" INTEGER NOT NULL DEFAULT 0,
    "tokens_out" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "log_uri" TEXT,
    "summary" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "exit_status" "RunExitStatus",

    CONSTRAINT "agent_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artifact" (
    "id" UUID NOT NULL,
    "run_id" UUID,
    "project_id" UUID NOT NULL,
    "type" "ArtifactType" NOT NULL,
    "path_or_uri" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "checksum" TEXT NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "artifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review" (
    "id" UUID NOT NULL,
    "task_id" UUID,
    "gate_id" UUID,
    "decision" "ReviewDecision" NOT NULL,
    "reviewer" TEXT NOT NULL,
    "feedback" TEXT,
    "decided_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "artifact_id" UUID,
    "anchor" JSONB,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "blocking" BOOLEAN NOT NULL DEFAULT false,
    "status" "QuestionStatus" NOT NULL DEFAULT 'open',
    "answer" TEXT,
    "answered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_profile" (
    "id" UUID NOT NULL,
    "role" "AgentRole" NOT NULL,
    "name" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "system_prompt" TEXT NOT NULL DEFAULT '',
    "allowed_tools" TEXT[],
    "max_turns" INTEGER NOT NULL,
    "budget_tokens" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agent_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_version" (
    "id" UUID NOT NULL,
    "skill_name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "git_sha" TEXT NOT NULL,
    "changelog" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "env" "DeploymentEnv" NOT NULL,
    "coolify_deployment_uuid" TEXT,
    "image_tag" TEXT NOT NULL,
    "status" "DeploymentStatus" NOT NULL DEFAULT 'queued',
    "triggered_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deployment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_code_key" ON "project"("code");

-- CreateIndex
CREATE INDEX "project_status_idx" ON "project"("status");

-- CreateIndex
CREATE INDEX "project_customer_id_idx" ON "project"("customer_id");

-- CreateIndex
CREATE INDEX "project_created_at_idx" ON "project"("created_at");

-- CreateIndex
CREATE INDEX "phase_status_idx" ON "phase"("status");

-- CreateIndex
CREATE UNIQUE INDEX "phase_project_id_code_key" ON "phase"("project_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "gate_phase_id_key" ON "gate"("phase_id");

-- CreateIndex
CREATE INDEX "gate_status_idx" ON "gate"("status");

-- CreateIndex
CREATE INDEX "task_status_idx" ON "task"("status");

-- CreateIndex
CREATE INDEX "task_phase_id_idx" ON "task"("phase_id");

-- CreateIndex
CREATE INDEX "task_created_at_idx" ON "task"("created_at");

-- CreateIndex
CREATE INDEX "task_status_priority_due_date_idx" ON "task"("status", "priority", "due_date");

-- CreateIndex
CREATE INDEX "task_dependency_depends_on_id_idx" ON "task_dependency"("depends_on_id");

-- CreateIndex
CREATE INDEX "agent_run_task_id_idx" ON "agent_run"("task_id");

-- CreateIndex
CREATE INDEX "agent_run_started_at_idx" ON "agent_run"("started_at");

-- CreateIndex
CREATE INDEX "agent_run_exit_status_idx" ON "agent_run"("exit_status");

-- CreateIndex
CREATE INDEX "artifact_project_id_idx" ON "artifact"("project_id");

-- CreateIndex
CREATE INDEX "artifact_run_id_idx" ON "artifact"("run_id");

-- CreateIndex
CREATE INDEX "artifact_created_at_idx" ON "artifact"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "artifact_project_id_path_or_uri_version_key" ON "artifact"("project_id", "path_or_uri", "version");

-- CreateIndex
CREATE INDEX "review_task_id_idx" ON "review"("task_id");

-- CreateIndex
CREATE INDEX "review_gate_id_idx" ON "review"("gate_id");

-- CreateIndex
CREATE INDEX "review_decided_at_idx" ON "review"("decided_at");

-- CreateIndex
CREATE INDEX "comment_review_id_idx" ON "comment"("review_id");

-- CreateIndex
CREATE INDEX "comment_artifact_id_idx" ON "comment"("artifact_id");

-- CreateIndex
CREATE INDEX "question_project_id_status_idx" ON "question"("project_id", "status");

-- CreateIndex
CREATE INDEX "question_created_at_idx" ON "question"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_profile_role_key" ON "agent_profile"("role");

-- CreateIndex
CREATE UNIQUE INDEX "skill_version_skill_name_version_key" ON "skill_version"("skill_name", "version");

-- CreateIndex
CREATE INDEX "deployment_project_id_idx" ON "deployment"("project_id");

-- CreateIndex
CREATE INDEX "deployment_status_idx" ON "deployment"("status");

-- CreateIndex
CREATE INDEX "deployment_created_at_idx" ON "deployment"("created_at");

-- CreateIndex
CREATE INDEX "audit_log_entity_entity_id_idx" ON "audit_log"("entity", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_actor_idx" ON "audit_log"("actor");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phase" ADD CONSTRAINT "phase_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate" ADD CONSTRAINT "gate_phase_id_fkey" FOREIGN KEY ("phase_id") REFERENCES "phase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task" ADD CONSTRAINT "task_phase_id_fkey" FOREIGN KEY ("phase_id") REFERENCES "phase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_depends_on_id_fkey" FOREIGN KEY ("depends_on_id") REFERENCES "task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_agent_profile_id_fkey" FOREIGN KEY ("agent_profile_id") REFERENCES "agent_profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_skill_version_id_fkey" FOREIGN KEY ("skill_version_id") REFERENCES "skill_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artifact" ADD CONSTRAINT "artifact_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artifact" ADD CONSTRAINT "artifact_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review" ADD CONSTRAINT "review_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review" ADD CONSTRAINT "review_gate_id_fkey" FOREIGN KEY ("gate_id") REFERENCES "gate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question" ADD CONSTRAINT "question_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment" ADD CONSTRAINT "deployment_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ───────────── Ràng buộc viết tay (DB-01) ─────────────

-- Review gắn đúng một trong task hoặc gate.
ALTER TABLE "review" ADD CONSTRAINT "review_target_exactly_one"
  CHECK (num_nonnulls("task_id", "gate_id") = 1);

-- Task không phụ thuộc chính nó.
ALTER TABLE "task_dependency" ADD CONSTRAINT "task_dependency_not_self"
  CHECK ("task_id" <> "depends_on_id");

-- Số lần chạy, token, chi phí không âm.
ALTER TABLE "task" ADD CONSTRAINT "task_attempt_non_negative" CHECK ("attempt" >= 0);
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_usage_non_negative"
  CHECK ("tokens_in" >= 0 AND "tokens_out" >= 0 AND "cost_usd" >= 0);

-- audit_log chỉ ghi thêm: chặn UPDATE/DELETE (TRUNCATE vẫn được, chỉ dùng khi reset DB test).
CREATE FUNCTION "audit_log_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % bị chặn', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "audit_log_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
