-- The factors the first try of a reset found, so that a later try removes those and no other
-- (`second-factor-reset.consumer.ts`). A column of its own, added after 0133 ran on installations.
-- Rows from before have none: their next try notes what it finds.
-- Rollback: ALTER TABLE "second_factor_reset" DROP COLUMN "removal_factor_ids". Only the note of a
-- reset that has not finished is lost, and the code before this one does not read it.
ALTER TABLE "second_factor_reset" ADD COLUMN "removal_factor_ids" text[];--> statement-breakpoint
GRANT UPDATE ("removal_factor_ids") ON "second_factor_reset" TO "pm_app";
