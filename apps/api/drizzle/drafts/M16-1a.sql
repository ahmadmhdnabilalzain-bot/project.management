-- M16-1a (design material samples 2): what a material sample adds to its submittal. Three tables,
-- each a part of a submittal revision (class GRT).
-- Restore: while the three tables are empty, drop them and the two functions below.
CREATE TABLE "sample_log_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"description" text NOT NULL,
	"received_on" date NOT NULL,
	"location" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sample_log_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "sample_revision_details" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"category_code" text NOT NULL,
	"system_code" text NOT NULL,
	"sample_kind" text NOT NULL,
	"responsible_org_id" uuid NOT NULL,
	"material_name_en" text,
	"material_name_ar" text,
	"manufacturer" text NOT NULL,
	"model_ref" text NOT NULL,
	"colour_finish" text,
	"supplier_name" text,
	"country_of_origin" text,
	"boq_item_ref" text,
	"test_certificate_expected" boolean NOT NULL,
	"photos_price_free_confirmed" boolean NOT NULL,
	"related_mas_submittal_id" uuid,
	"applies_project_wide" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sample_revision_details_revision_uq" UNIQUE("tenant_id","submittal_revision_id"),
	CONSTRAINT "sample_revision_details_name_present" CHECK (coalesce(btrim("sample_revision_details"."material_name_en"), '') <> '' or coalesce(btrim("sample_revision_details"."material_name_ar"), '') <> ''),
	CONSTRAINT "sample_revision_details_system_valid" CHECK ("sample_revision_details"."system_code" in ('architectural_finishes', 'plumbing_sanitary', 'electrical_lighting', 'hvac', 'fire_and_life_safety', 'facade', 'external_works', 'other')),
	CONSTRAINT "sample_revision_details_kind_valid" CHECK ("sample_revision_details"."sample_kind" in ('physical_sample', 'mock_up', 'finish_board')),
	CONSTRAINT "sample_revision_details_country_valid" CHECK ("sample_revision_details"."country_of_origin" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "sample_usage_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"location_node_id" uuid NOT NULL,
	CONSTRAINT "sample_usage_locations_once_uq" UNIQUE("tenant_id","submittal_revision_id","location_node_id")
);
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sample_log_entries" ADD CONSTRAINT "sample_log_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_log_entries" ADD CONSTRAINT "sample_log_entries_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_log_entries" ADD CONSTRAINT "sample_log_entries_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_responsible_fk" FOREIGN KEY ("tenant_id","responsible_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_mas_fk" FOREIGN KEY ("tenant_id","project_id","related_mas_submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" ADD CONSTRAINT "sample_usage_locations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" ADD CONSTRAINT "sample_usage_locations_node_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" ADD CONSTRAINT "sample_usage_locations_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" ADD CONSTRAINT "sample_usage_locations_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "sample_log_entries_revision_idx" ON "sample_log_entries" USING btree ("tenant_id","submittal_revision_id","created_at");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "sample_log_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("sample_log_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_log_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("sample_log_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_log_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "sample_log_entries" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("sample_log_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_log_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_log_entries"."tenant_id"
        and "record_party_grant"."project_id" = "sample_log_entries"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_log_entries"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("sample_log_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_log_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_log_entries"."tenant_id"
        and "record_party_grant"."project_id" = "sample_log_entries"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_log_entries"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "sample_log_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "sample_log_entries" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "sample_log_entries" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "sample_log_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_log_entries"."tenant_id"
      and "record_party_grant"."project_id" = "sample_log_entries"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_log_entries"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "sample_log_entries" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_log_entries"."tenant_id"
      and "record_party_grant"."project_id" = "sample_log_entries"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_log_entries"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "sample_log_entries" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_log_entries"."tenant_id"
      and "record_party_grant"."project_id" = "sample_log_entries"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_log_entries"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "sample_revision_details" AS PERMISSIVE FOR ALL TO "pm_app" USING ("sample_revision_details"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_revision_details"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("sample_revision_details"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_revision_details"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "sample_revision_details" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("sample_revision_details"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_revision_details"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_revision_details"."tenant_id"
        and "record_party_grant"."project_id" = "sample_revision_details"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_revision_details"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("sample_revision_details"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_revision_details"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_revision_details"."tenant_id"
        and "record_party_grant"."project_id" = "sample_revision_details"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_revision_details"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "sample_revision_details" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "sample_revision_details" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "sample_revision_details" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "sample_revision_details" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_revision_details"."tenant_id"
      and "record_party_grant"."project_id" = "sample_revision_details"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_revision_details"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "sample_revision_details" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_revision_details"."tenant_id"
      and "record_party_grant"."project_id" = "sample_revision_details"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_revision_details"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "sample_revision_details" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_revision_details"."tenant_id"
      and "record_party_grant"."project_id" = "sample_revision_details"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_revision_details"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "sample_usage_locations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("sample_usage_locations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_usage_locations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("sample_usage_locations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "sample_usage_locations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "sample_usage_locations" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("sample_usage_locations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_usage_locations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_usage_locations"."tenant_id"
        and "record_party_grant"."project_id" = "sample_usage_locations"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_usage_locations"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("sample_usage_locations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "sample_usage_locations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "sample_usage_locations"."tenant_id"
        and "record_party_grant"."project_id" = "sample_usage_locations"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "sample_usage_locations"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "sample_usage_locations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "sample_usage_locations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "sample_usage_locations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "sample_usage_locations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_usage_locations"."tenant_id"
      and "record_party_grant"."project_id" = "sample_usage_locations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_usage_locations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "sample_usage_locations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_usage_locations"."tenant_id"
      and "record_party_grant"."project_id" = "sample_usage_locations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_usage_locations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "sample_usage_locations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "sample_usage_locations"."tenant_id"
      and "record_party_grant"."project_id" = "sample_usage_locations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "sample_usage_locations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "sample_log_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('sample_log_entries'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
ALTER TABLE "sample_revision_details" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('sample_revision_details'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
ALTER TABLE "sample_usage_locations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('sample_usage_locations'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- The details and the places of use are evidence with their revision: they change on a draft only.
-- The share lock makes a submit and a change queue.
CREATE FUNCTION "sample_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid;
	v_revision uuid;
	v_state text;
BEGIN
	IF TG_OP = 'DELETE' THEN
		v_tenant := OLD.tenant_id;
		v_revision := OLD.submittal_revision_id;
	ELSE
		v_tenant := NEW.tenant_id;
		v_revision := NEW.submittal_revision_id;
	END IF;
	SELECT r.state INTO v_state FROM public.submittal_revisions r
	WHERE r.tenant_id = v_tenant AND r.id = v_revision FOR SHARE;
	IF v_state IS DISTINCT FROM 'draft' THEN
		RAISE EXCEPTION 'the sample details of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "sample_revision_details_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "sample_revision_details"
FOR EACH ROW EXECUTE FUNCTION "sample_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "sample_usage_locations_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "sample_usage_locations"
FOR EACH ROW EXECUTE FUNCTION "sample_follows_its_revision"();
--> statement-breakpoint
-- The log takes entries until the review of its revision ends.
CREATE FUNCTION "sample_log_follows_its_review"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_state text;
BEGIN
	SELECT r.state INTO v_state FROM public.submittal_revisions r
	WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.submittal_revision_id FOR SHARE;
	IF v_state IS NULL OR v_state NOT IN ('draft', 'submitted', 'in_review') THEN
		RAISE EXCEPTION 'the sample log of a closed revision takes no entry' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "sample_log_entries_follow_review" BEFORE INSERT ON "sample_log_entries"
FOR EACH ROW EXECUTE FUNCTION "sample_log_follows_its_review"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "sample_revision_details" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "sample_usage_locations" TO "pm_app";
--> statement-breakpoint
-- The log is written once: a wrong entry is answered by a new one.
GRANT SELECT, INSERT ON "sample_log_entries" TO "pm_app";
