-- A pass or fail criterion carries no weight (docs/design/tender.md 4.4). No installation holds a
-- tender yet, so there are no rows to correct first. Rollback: drop the constraint.
ALTER TABLE "tender_criteria" ADD CONSTRAINT "tender_criteria_pass_fail_weight" CHECK (not "tender_criteria"."is_pass_fail" or "tender_criteria"."weight_pct" = 0);
