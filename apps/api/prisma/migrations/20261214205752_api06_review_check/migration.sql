-- API-06: một review gắn đúng một trong task hoặc gate (design mục 6).
ALTER TABLE "review" ADD CONSTRAINT "review_target_check"
  CHECK (("task_id" IS NULL) <> ("gate_id" IS NULL));
