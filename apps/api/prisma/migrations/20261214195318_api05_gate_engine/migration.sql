-- AlterTable
ALTER TABLE "gate" ADD COLUMN     "metrics" JSONB NOT NULL DEFAULT '{}';


-- Checklist cũ [{item, checked}] → [{key, item, checked, auto}] theo GATE_CHECKLISTS (API-05).
-- Ghép theo mã gate + thứ tự mục; mục auto bắt đầu chưa tick (API tự tính lại từ số liệu).
WITH def(code, idx, key, label, auto) AS (
  VALUES
    ('G1', 1, 'no_blocking_questions', 'Không còn câu hỏi blocking', true),
    ('G1', 2, 'scope_clear', 'Phạm vi in/out rõ ràng', false),
    ('G1', 3, 'nfr_defined', 'Có NFR (hiệu năng, bảo mật, khả dụng)', false),
    ('G1', 4, 'acceptance_criteria', 'Có tiêu chí nghiệm thu ở mức tổng quát', false),
    ('G2', 1, 'stories_gherkin', 'Mỗi story có acceptance criteria dạng Given/When/Then', false),
    ('G3', 1, 'design_consistent', 'C4 + ERD + OpenAPI nhất quán với nhau', false),
    ('G3', 2, 'mock_covers_stories', 'Mock UI phủ toàn bộ story', false),
    ('G3', 3, 'adr_written', 'ADR cho các quyết định lớn', false),
    ('G3', 4, 'threat_model_mitigated', 'Threat model không còn rủi ro High chưa có biện pháp', false),
    ('G4', 1, 'ci_green', 'CI xanh', true),
    ('G4', 2, 'coverage_80', 'Coverage ≥ 80% ở code mới', true),
    ('G4', 3, 'no_review_blockers', 'Reviewer agent không còn comment mức blocker', true),
    ('G5', 1, 'e2e_pass', 'E2E pass 100% luồng chính', true),
    ('G5', 2, 'no_critical_high_bugs', 'Không còn bug Critical/High', true),
    ('G5', 3, 'k6_meets_nfr', 'Kết quả k6 đạt NFR', false),
    ('G6', 1, 'no_critical_high_vulns', '0 lỗ hổng Critical/High chưa xử lý (hoặc có exception được ký)', true),
    ('G7', 1, 'smoke_pass', 'Smoke test production pass', true),
    ('G7', 2, 'stable_24h', 'Error rate và uptime ổn định 24h', false),
    ('G7', 3, 'docs_handed_over', 'Bàn giao tài liệu', false)
)
UPDATE "gate" AS g
SET "checklist" = COALESCE((
  SELECT jsonb_agg(
    jsonb_build_object(
      'key', def.key,
      'item', def.label,
      'checked', CASE WHEN def.auto THEN false ELSE COALESCE((old.value->>'checked')::boolean, false) END,
      'auto', def.auto
    ) ORDER BY def.idx)
  FROM def
  LEFT JOIN jsonb_array_elements(g."checklist") WITH ORDINALITY AS old(value, idx) ON old.idx = def.idx
  WHERE def.code = g."code"::text
), '[]'::jsonb);
