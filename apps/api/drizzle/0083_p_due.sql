-- The date a review is due, fixed when it reaches the consultant (design 02 section 2.3).
ALTER TABLE "submittal_revisions" ADD COLUMN "review_due_on" date;--> statement-breakpoint
-- Rows that reached the consultant before: the date their step is already due, so that the record
-- and its reminders agree. A step of the first chain has none: it gets fourteen days from when it
-- opened, moved on to a working day of the tenant. The window turns off FORCE ROW LEVEL SECURITY,
-- under which the schema owner, having no policy, would read and fill nothing and say nothing (as
-- in 0014).
ALTER TABLE "submittal_revisions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_calendar" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_calendar_holiday" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "submittal_revisions" AS v
   SET "review_due_on" = COALESCE((s."due_at" AT TIME ZONE 'Asia/Dubai')::date, (
     SELECT d::date
       FROM generate_series(
              (s."opened_at" AT TIME ZONE 'Asia/Dubai')::date + 14,
              (s."opened_at" AT TIME ZONE 'Asia/Dubai')::date + 74,
              interval '1 day') AS d
      WHERE NOT extract(isodow FROM d)::smallint = ANY (COALESCE(
              (SELECT c."weekend_days" FROM "tenant_calendar" AS c
                WHERE c."tenant_id" = v."tenant_id"),
              '{6,7}'::smallint[]))
        AND NOT EXISTS (SELECT 1 FROM "tenant_calendar_holiday" AS h
                         WHERE h."tenant_id" = v."tenant_id" AND h."holiday_date" = d::date)
      ORDER BY d
      LIMIT 1))
  FROM "submittal_review_steps" AS r, "grt_workflow_step" AS s
 WHERE r."submittal_revision_id" = v."id" AND r."step_key" = 'consultantReview'
   AND s."id" = r."workflow_step_id"
   AND s."instance_id" = v."workflow_instance_id" AND s."cycle" = v."workflow_cycle"
   AND v."state" <> 'draft';--> statement-breakpoint
ALTER TABLE "tenant_calendar_holiday" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_calendar" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No revision is born with the date and no draft is given one. Once given it never moves. A recall
-- makes the revision a draft again and takes it away; the next round gives a new one.
CREATE FUNCTION "submittal_review_due_is_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."review_due_on" IS NOT NULL THEN
      RAISE EXCEPTION 'a new revision has no review due date' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."review_due_on" IS NULL THEN
    IF NEW."review_due_on" IS NOT NULL AND NEW."state" = 'draft' THEN
      RAISE EXCEPTION 'a draft has no review due date' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."review_due_on" IS DISTINCT FROM OLD."review_due_on"
     AND NOT (NEW."review_due_on" IS NULL AND NEW."state" = 'draft') THEN
    RAISE EXCEPTION 'the review due date of a sent revision does not change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_review_due_is_kept" BEFORE INSERT OR UPDATE OF "review_due_on", "state"
  ON "submittal_revisions" FOR EACH ROW EXECUTE FUNCTION "submittal_review_due_is_kept"();
--> statement-breakpoint
-- The date by which a sent-back revision has to come again, fixed by the decision that sent it
-- back and part of what that decision's signature covers. No revision is born with it, only one
-- under review or sent back is given it, and once given it does not change.
ALTER TABLE "submittal_revisions" ADD COLUMN "resubmission_due_on" date;--> statement-breakpoint
CREATE FUNCTION "submittal_resubmission_due_is_kept"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."resubmission_due_on" IS NOT NULL THEN
      RAISE EXCEPTION 'a new revision has no resubmission due date'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."resubmission_due_on" IS NULL THEN
    IF NEW."resubmission_due_on" IS NOT NULL
       AND NEW."state" NOT IN ('submitted', 'in_review', 'returned', 'rejected') THEN
      RAISE EXCEPTION 'only a decision that sends back gives a resubmission due date'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."resubmission_due_on" IS DISTINCT FROM OLD."resubmission_due_on" THEN
    RAISE EXCEPTION 'the resubmission due date of a decided revision does not change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_resubmission_due_is_kept" BEFORE INSERT OR UPDATE OF "resubmission_due_on"
  ON "submittal_revisions" FOR EACH ROW EXECUTE FUNCTION "submittal_resubmission_due_is_kept"();
