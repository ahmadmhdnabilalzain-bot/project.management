-- A moved meeting keeps the slot of the rule it was generated for, and a series that was ended
-- says why (design 03 section 3.3).
-- Rollback/restore: DROP TRIGGER "meetings_slot_date_frozen", DROP FUNCTION of the same name,
-- DROP COLUMN "meetings"."slot_date" and "meeting_series"."end_reason". The slots and the reasons
-- are lost with them, so once a series has been ended restore the pre-migration backup instead.
ALTER TABLE "meetings" ADD COLUMN "slot_date" date;
--> statement-breakpoint
-- FORCE row security would hide every row from this role. The version must not move either: a
-- screen that is open holds it.
ALTER TABLE "meetings" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meetings" DISABLE TRIGGER "meetings_bump_row_version";
--> statement-breakpoint
-- A meeting moved before this migration left no trace of its slot; its date is the best there is.
UPDATE "meetings" SET "slot_date" = "occurrence_date";
--> statement-breakpoint
ALTER TABLE "meetings" ENABLE TRIGGER "meetings_bump_row_version";
--> statement-breakpoint
ALTER TABLE "meetings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meetings" ALTER COLUMN "slot_date" SET NOT NULL;
--> statement-breakpoint
CREATE FUNCTION "meetings_slot_date_frozen"() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.slot_date IS DISTINCT FROM OLD.slot_date THEN
		RAISE EXCEPTION 'the slot a meeting was generated for does not change'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'meetings_slot_date_frozen';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "meetings_slot_date_frozen" BEFORE UPDATE ON "meetings"
  FOR EACH ROW EXECUTE FUNCTION "meetings_slot_date_frozen"();
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD COLUMN "end_reason" text;
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_end_has_reason" CHECK (("meeting_series"."status" = 'ended') = ("meeting_series"."end_reason" is not null));
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_end_reason_length" CHECK (length("meeting_series"."end_reason") <= 500);
--> statement-breakpoint
GRANT UPDATE ("end_reason") ON "meeting_series" TO "pm_app";
