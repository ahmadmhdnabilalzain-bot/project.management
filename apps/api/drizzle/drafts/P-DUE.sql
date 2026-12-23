-- The date a review is due, fixed when the revision is sent (design 02 section 2.3).
ALTER TABLE "submittal_revisions" ADD COLUMN "review_due_on" date;--> statement-breakpoint
-- Rows sent before: the same count, from the date in the UAE. Every kind that exists has 14 days.
UPDATE "submittal_revisions"
   SET "review_due_on" = ("submitted_at" AT TIME ZONE 'Asia/Dubai')::date + 14
 WHERE "submitted_at" IS NOT NULL;--> statement-breakpoint
-- The date never moves once given. A recall makes the revision a draft again and takes it away;
-- the next submit gives a new one.
CREATE FUNCTION "submittal_review_due_is_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."review_due_on" IS NOT NULL
     AND NEW."review_due_on" IS DISTINCT FROM OLD."review_due_on"
     AND NOT (NEW."review_due_on" IS NULL AND NEW."state" = 'draft') THEN
    RAISE EXCEPTION 'the review due date of a sent revision does not change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_review_due_is_kept" BEFORE UPDATE OF "review_due_on", "state"
  ON "submittal_revisions" FOR EACH ROW EXECUTE FUNCTION "submittal_review_due_is_kept"();
--> statement-breakpoint
-- The date by which a sent-back revision has to come again, fixed by the decision that sent it
-- back and part of what that decision's signature covers: once given it does not change.
ALTER TABLE "submittal_revisions" ADD COLUMN "resubmission_due_on" date;--> statement-breakpoint
CREATE FUNCTION "submittal_resubmission_due_is_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."resubmission_due_on" IS NOT NULL
     AND NEW."resubmission_due_on" IS DISTINCT FROM OLD."resubmission_due_on" THEN
    RAISE EXCEPTION 'the resubmission due date of a decided revision does not change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_resubmission_due_is_kept" BEFORE UPDATE OF "resubmission_due_on"
  ON "submittal_revisions" FOR EACH ROW EXECUTE FUNCTION "submittal_resubmission_due_is_kept"();
