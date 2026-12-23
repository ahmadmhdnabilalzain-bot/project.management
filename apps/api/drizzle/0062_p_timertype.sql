-- A timer carries the record type of its instance, so that the tick can leave out the timers of a
-- switched-off module before it takes its batch. It is copied by the database when the timer is
-- created and never changes: `pm_app` has no UPDATE on the column.
ALTER TABLE "workflow_timer" ADD COLUMN "record_type" text;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD COLUMN "record_type" text;--> statement-breakpoint
-- The migration owner has no tenant: without this window it would fill no row. The guard of open
-- instances is off for the fill alone, because timers of closed steps are filled too.
ALTER TABLE "workflow_timer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_instance" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_timer" DISABLE TRIGGER "workflow_timer_parent_open";--> statement-breakpoint
ALTER TABLE "con_workflow_timer" DISABLE TRIGGER "con_workflow_timer_parent_open";--> statement-breakpoint
UPDATE "workflow_timer" timer SET "record_type" = instance."record_type"
  FROM "workflow_instance" instance
 WHERE instance."tenant_id" = timer."tenant_id" AND instance."id" = timer."instance_id";--> statement-breakpoint
UPDATE "con_workflow_timer" timer SET "record_type" = instance."record_type"
  FROM "con_workflow_instance" instance
 WHERE instance."tenant_id" = timer."tenant_id" AND instance."id" = timer."instance_id";--> statement-breakpoint
ALTER TABLE "workflow_timer" ENABLE TRIGGER "workflow_timer_parent_open";--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ENABLE TRIGGER "con_workflow_timer_parent_open";--> statement-breakpoint
ALTER TABLE "workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_timer" ALTER COLUMN "record_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ALTER COLUMN "record_type" SET NOT NULL;--> statement-breakpoint
-- Runs as the writer, under its row security. For an instance it cannot see the column is left
-- empty, not null, so that the foreign key to the instance stays what refuses the row, as before.
-- TG_ARGV[0] is the instance table of the family.
CREATE FUNCTION "workflow_timer_record_type"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  EXECUTE format('SELECT record_type FROM public.%I WHERE tenant_id = $1 AND id = $2', TG_ARGV[0])
     INTO NEW.record_type USING NEW.tenant_id, NEW.instance_id;
  NEW.record_type := coalesce(NEW.record_type, '');
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "workflow_timer_record_type" BEFORE INSERT ON "workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_record_type"('workflow_instance');--> statement-breakpoint
CREATE TRIGGER "con_workflow_timer_record_type" BEFORE INSERT ON "con_workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_record_type"('con_workflow_instance');--> statement-breakpoint
-- The due query walks the pending timers in fire order; the type is in the index so that the
-- timers of a switched-off module are passed over without reading their rows. The GRT timers
-- have the column already; the statement below only says that this draft changes their table.
ALTER TABLE "grt_workflow_timer" ALTER COLUMN "record_type" SET NOT NULL;--> statement-breakpoint
DROP INDEX "workflow_timer_due_idx";--> statement-breakpoint
DROP INDEX "grt_workflow_timer_due_idx";--> statement-breakpoint
DROP INDEX "con_workflow_timer_due_idx";--> statement-breakpoint
CREATE INDEX "workflow_timer_due_idx" ON "workflow_timer" USING btree ("fire_at","record_type") WHERE "workflow_timer"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "grt_workflow_timer_due_idx" ON "grt_workflow_timer" USING btree ("fire_at","record_type") WHERE "grt_workflow_timer"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "con_workflow_timer_due_idx" ON "con_workflow_timer" USING btree ("fire_at","record_type") WHERE "con_workflow_timer"."status" = 'pending';--> statement-breakpoint
-- A timer whose own module is on can still need one that is off, through a hook of its record.
ALTER TABLE "workflow_timer_attempt" DROP CONSTRAINT "workflow_timer_attempt_error_code_valid";--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" ADD CONSTRAINT "workflow_timer_attempt_error_code_valid" CHECK ("workflow_timer_attempt"."last_error_code" is null or "workflow_timer_attempt"."last_error_code" in ('NO_ACCESS', 'INSTANCE_BUSY', 'DATABASE_ERROR', 'UNEXPECTED', 'MODULE_DISABLED'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "workflow_timer_attempt_count"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  tries integer;
BEGIN
  IF current_user <> 'pm_app' THEN
    RETURN NEW;
  END IF;
  IF NEW.last_error_code IS NULL THEN
    IF OLD.parked_at IS NULL THEN
      RETURN NULL;
    END IF;
    NEW.attempts := 0;
    NEW.error_attempts := 0;
    NEW.next_attempt_at := NULL;
    NEW.parked_at := NULL;
    NEW.limit_crossed_by := NULL;
    RETURN NEW;
  END IF;
  IF OLD.parked_at IS NOT NULL THEN
    -- Nothing more is counted, but a loss of access is still remembered: a deemed outcome that
    -- was held back for it must stay withheld after a retry.
    IF NEW.last_error_code = 'NO_ACCESS' AND OLD.access_lost_at IS NULL THEN
      OLD.access_lost_at := now();
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.last_error_code = 'MODULE_DISABLED' THEN
    -- Not a failure: a module this step needs is off. It steps back from the head of the queue,
    -- so that others get their turn, and comes no closer to being parked.
    NEW.next_attempt_at := now() + interval '15 minutes';
    RETURN NEW;
  END IF;
  NEW.attempts := OLD.attempts + 1;
  IF NEW.last_error_code = 'NO_ACCESS' THEN
    tries := NEW.attempts - OLD.error_attempts;
    NEW.access_lost_at := coalesce(OLD.access_lost_at, now());
    IF tries = 8 THEN
      NEW.limit_crossed_by := pg_current_xact_id()::text::bigint;
    END IF;
  ELSE
    tries := OLD.error_attempts + 1;
    NEW.error_attempts := tries;
    IF tries >= 8 THEN
      NEW.parked_at := now();
      NEW.limit_crossed_by := pg_current_xact_id()::text::bigint;
    END IF;
  END IF;
  -- The wait follows the count of this cause. The exponent is capped: doubling stops mattering,
  -- and a blocked timer is retried for months.
  NEW.next_attempt_at := now() + make_interval(secs => least(60 * power(2, least(tries - 1, 10)), 3600));
  RETURN NEW;
END;
$$;
