-- AlterTable
ALTER TABLE "task" ADD COLUMN     "dispatched_at" TIMESTAMPTZ(3),
ADD COLUMN     "not_before" TIMESTAMPTZ(3);

