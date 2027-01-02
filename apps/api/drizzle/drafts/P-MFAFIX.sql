-- A second factor reset keeps which factors its first try found, so that a replay removes no other.
-- Rollback: ALTER TABLE "second_factor_reset" DROP COLUMN "removal_factor_ids"; the code of before
-- reads nothing of it.
ALTER TABLE "second_factor_reset" ADD COLUMN "removal_factor_ids" text[];--> statement-breakpoint
GRANT UPDATE ("removal_factor_ids") ON "second_factor_reset" TO "pm_app";
