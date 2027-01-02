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
--> statement-breakpoint
-- The register is read by the whole project, so row security cannot keep a change to a company
-- that has a part in the entry. These do, as for the inserts: the company answers for the
-- material, holds the sample, or can read a revision of it, or of the sample that takes its place.
CREATE FUNCTION "approved_sample_is_of_the_writer"(p_tenant uuid, p_project uuid, p_sample uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT EXISTS (
		SELECT 1 FROM public.approved_samples s
		WHERE s.tenant_id = p_tenant AND s.project_id = p_project AND s.id = p_sample AND (
			nullif(current_setting('app.party_org_id', true), '')::uuid
				IN (s.responsible_org_id, s.custody_holder_org_id)
			OR EXISTS (
				SELECT 1 FROM public.submittal_revisions r
				WHERE r.tenant_id = s.tenant_id AND r.project_id = s.project_id
					AND r.submittal_id = s.submittal_id
			)
		)
	);
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "approved_sample_is_of_the_writer"(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "approved_sample_is_of_the_writer"(uuid, uuid, uuid) TO "pm_app";
--> statement-breakpoint
CREATE FUNCTION "approved_sample_changed_by_its_company"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF public.approved_sample_is_of_the_writer(OLD.tenant_id, OLD.project_id, OLD.id) THEN
		RETURN NEW;
	END IF;
	-- Whoever approves a replacement supersedes what it replaces, and does nothing else to it.
	IF NEW.status = 'superseded' AND EXISTS (
		SELECT 1 FROM public.approved_samples n
		JOIN public.approved_sample_versions v ON v.id = n.current_version_id AND v.tenant_id = n.tenant_id
		WHERE n.tenant_id = OLD.tenant_id AND n.project_id = OLD.project_id
			AND n.id = NEW.superseded_by_sample_id
			AND v.approved_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
	) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'only a company with a part in the entry changes it'
		USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "approved_samples_changed_by_its_company" BEFORE UPDATE ON "approved_samples"
FOR EACH ROW EXECUTE FUNCTION "approved_sample_changed_by_its_company"();
--> statement-breakpoint
-- The same rule for what hangs from an entry: its places and its log.
CREATE FUNCTION "approved_sample_part_written_by_its_company"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	part record;
BEGIN
	IF TG_OP = 'DELETE' THEN
		part := OLD;
	ELSE
		part := NEW;
	END IF;
	IF NOT public.approved_sample_is_of_the_writer(
		part.tenant_id, part.project_id, part.approved_sample_id) THEN
		RAISE EXCEPTION 'only a company with a part in the entry changes it'
			USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN part;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "approved_sample_areas_by_its_company" BEFORE INSERT OR DELETE
ON "approved_sample_areas"
FOR EACH ROW EXECUTE FUNCTION "approved_sample_part_written_by_its_company"();
--> statement-breakpoint
CREATE TRIGGER "sample_custody_events_by_its_company" BEFORE INSERT ON "sample_custody_events"
FOR EACH ROW EXECUTE FUNCTION "approved_sample_part_written_by_its_company"();
