-- M16-3a (design material samples 2.5, 3.4): where an approved sample is kept, class WSH. A log
-- that is only added to, and its latest entry copied on the register for the list.
-- Restore: while sample_custody_events is empty, drop it, its function and the four custody_*
-- columns of approved_samples.
ALTER TABLE "approved_samples"
	ADD COLUMN "custody_state" text,
	ADD COLUMN "custody_place_text" text,
	ADD COLUMN "custody_holder_org_id" uuid,
	ADD COLUMN "custody_recorded_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "sample_custody_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_sample_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"event_kind" text NOT NULL,
	"place_kind" text,
	"place_text" text,
	"place_location_node_id" uuid,
	"holder_org_id" uuid NOT NULL,
	"note" text,
	"recorded_by" uuid NOT NULL,
	CONSTRAINT "sample_custody_events_seq_uq" UNIQUE("tenant_id","approved_sample_id","seq"),
	CONSTRAINT "sample_custody_events_kind_valid" CHECK ("sample_custody_events"."event_kind" in ('recorded', 'moved', 'loaned', 'returned', 'consumed_in_works', 'disposed', 'lost')),
	CONSTRAINT "sample_custody_events_place_valid" CHECK ("sample_custody_events"."place_kind" in ('sample_room', 'sample_board', 'site_office', 'consultant_office', 'client_office', 'supplier', 'other')),
	CONSTRAINT "sample_custody_events_place_whole" CHECK (("sample_custody_events"."place_kind" is null) = ("sample_custody_events"."place_text" is null))
);
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_holder_fk" FOREIGN KEY ("tenant_id","custody_holder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ADD CONSTRAINT "sample_custody_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ADD CONSTRAINT "sample_custody_events_sample_fk" FOREIGN KEY ("tenant_id","project_id","approved_sample_id") REFERENCES "public"."approved_samples"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ADD CONSTRAINT "sample_custody_events_holder_fk" FOREIGN KEY ("tenant_id","holder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ADD CONSTRAINT "sample_custody_events_node_fk" FOREIGN KEY ("tenant_id","project_id","place_location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_custody_events" ADD CONSTRAINT "sample_custody_events_recorder_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "sample_custody_events" AS PERMISSIVE FOR ALL TO "pm_app" USING ("sample_custody_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_custody_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("sample_custody_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_custody_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "sample_custody_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A move is a fact: it is corrected by recording the next one (design 2.5).
CREATE FUNCTION "sample_custody_refuse_change"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
	RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "sample_custody_refuse_change"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "sample_custody_events_append_only" BEFORE UPDATE OR DELETE ON "sample_custody_events"
FOR EACH ROW EXECUTE FUNCTION "sample_custody_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "sample_custody_events_no_truncate" BEFORE TRUNCATE ON "sample_custody_events"
FOR EACH STATEMENT EXECUTE FUNCTION "sample_custody_refuse_change"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "sample_custody_events" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("custody_state", "custody_place_text", "custody_holder_org_id",
	"custody_recorded_at") ON "approved_samples" TO "pm_app";
