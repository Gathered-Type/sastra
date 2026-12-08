-- Custom SQL migration file, put your code below! --
-- Convert previously stored whole percentages to basis points.
UPDATE "budget_scope_presentations"
SET "deduction_bps" = "deduction_bps" * 100
WHERE "deduction_bps" > 0
  AND "deduction_bps" < 100;
