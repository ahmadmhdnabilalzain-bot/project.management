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
CREATE INDEX "con_workflow_timer_due_idx" ON "con_workflow_timer" USING btree ("fire_at","record_type") WHERE "con_workflow_timer"."status" = 'pending';
