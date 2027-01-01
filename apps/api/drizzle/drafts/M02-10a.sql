-- M02-10a (design 02 §2.4.7): the project's pre-submission checks and what each run found.
-- Restore: drop `submittal_precheck_results`, its function, and `precheck_settings`.
CREATE TABLE "precheck_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"check_key" text NOT NULL,
	"enabled" boolean NOT NULL,
	"severity" text NOT NULL,
	"kinds" text[] NOT NULL,
	"params" jsonb NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "precheck_settings_check_uq" UNIQUE("tenant_id","project_id","check_key"),
	CONSTRAINT "precheck_settings_key_valid" CHECK ("precheck_settings"."check_key" in ('title_block_present', 'revision_scheme', 'file_name_convention')),
	CONSTRAINT "precheck_settings_severity_valid" CHECK ("precheck_settings"."severity" in ('block', 'warn'))
);
--> statement-breakpoint
ALTER TABLE "precheck_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "submittal_precheck_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"run_kind" text NOT NULL,
	"attachment_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"check_key" text NOT NULL,
	"result" text NOT NULL,
	"severity" text NOT NULL,
	"sheet_ref" text,
	"detail_code" text,
	"found_value" text,
	"expected_value" text,
	"rules_version" integer NOT NULL,
	"run_by" uuid NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_precheck_results_key_valid" CHECK ("submittal_precheck_results"."check_key" in ('title_block_present', 'revision_scheme', 'file_name_convention')),
	CONSTRAINT "submittal_precheck_results_result_valid" CHECK ("submittal_precheck_results"."result" in ('pass', 'fail', 'not_checkable')),
	CONSTRAINT "submittal_precheck_results_values_short" CHECK (coalesce(char_length("submittal_precheck_results"."found_value"), 0) <= 64 and coalesce(char_length("submittal_precheck_results"."expected_value"), 0) <= 120)
);
--> statement-breakpoint
ALTER TABLE "submittal_precheck_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "precheck_settings" ADD CONSTRAINT "precheck_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "precheck_settings" ADD CONSTRAINT "precheck_settings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "precheck_settings" ADD CONSTRAINT "precheck_settings_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "precheck_settings" ADD CONSTRAINT "precheck_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_precheck_results" ADD CONSTRAINT "submittal_precheck_results_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_precheck_results" ADD CONSTRAINT "submittal_precheck_results_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "submittal_precheck_results_revision_idx" ON "submittal_precheck_results" USING btree ("tenant_id","submittal_revision_id","run_at");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "precheck_settings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("precheck_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "precheck_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("precheck_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "precheck_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_precheck_results" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_precheck_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_precheck_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_precheck_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_precheck_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_precheck_results" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_precheck_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_precheck_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_precheck_results"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_precheck_results"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_precheck_results"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_precheck_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_precheck_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_precheck_results"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_precheck_results"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_precheck_results"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_precheck_results" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_precheck_results" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_precheck_results" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_precheck_results" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_precheck_results"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_precheck_results"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_precheck_results"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_precheck_results" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_precheck_results"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_precheck_results"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_precheck_results"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_precheck_results" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_precheck_results"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_precheck_results"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_precheck_results"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "precheck_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_precheck_results" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_precheck_results'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- What a run found is evidence: it is added to and never changed.
CREATE FUNCTION "precheck_result_is_never_changed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'a check result is never changed' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_precheck_results_kept" BEFORE UPDATE OR DELETE ON "submittal_precheck_results"
	FOR EACH ROW EXECUTE FUNCTION "precheck_result_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "submittal_precheck_results_no_truncate" BEFORE TRUNCATE ON "submittal_precheck_results"
	FOR EACH STATEMENT EXECUTE FUNCTION "precheck_result_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "precheck_settings_bump_row_version" BEFORE UPDATE ON "precheck_settings"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "precheck_settings" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "submittal_precheck_results" TO "pm_app";
