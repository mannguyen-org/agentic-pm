-- CreateEnum
CREATE TYPE "RequirementFileStatus" AS ENUM ('pending', 'uploaded');

-- CreateTable
CREATE TABLE "requirement_file" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" TEXT,
    "status" "RequirementFileStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploaded_at" TIMESTAMPTZ(3),

    CONSTRAINT "requirement_file_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "requirement_file_object_key_key" ON "requirement_file"("object_key");

-- CreateIndex
CREATE INDEX "requirement_file_project_id_status_idx" ON "requirement_file"("project_id", "status");

-- AddForeignKey
ALTER TABLE "requirement_file" ADD CONSTRAINT "requirement_file_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- API-03: ràng buộc dữ liệu
ALTER TABLE "requirement_file" ADD CONSTRAINT "requirement_file_size_positive" CHECK ("size" > 0);
ALTER TABLE "requirement_file" ADD CONSTRAINT "requirement_file_sha256_hex" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "requirement_file" ADD CONSTRAINT "requirement_file_uploaded_has_hash" CHECK ("status" = 'pending' OR ("sha256" IS NOT NULL AND "uploaded_at" IS NOT NULL));
