-- M07-2b: files of a work inspection, behind record grants. Applies after M07-2a. Restore:
-- before any file is added, drop the table; afterwards, restore the pre-migration backup.
CREATE TABLE "inspection_attempt_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inspection_attempt_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inspection_attempt_files" ADD CONSTRAINT "inspection_attempt_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inspection_attempt_files" ADD CONSTRAINT "inspection_attempt_files_attempt_fk" FOREIGN KEY ("tenant_id","project_id","id") REFERENCES "public"."inspection_attempts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "inspection_attempt_files" AS PERMISSIVE FOR ALL TO "pm_app" USING ("inspection_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("inspection_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "inspection_attempt_files" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("inspection_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "inspection_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "inspection_attempt_files"."tenant_id"
        and "record_party_grant"."project_id" = "inspection_attempt_files"."project_id"
        and "record_party_grant"."record_type" = 'wir'
        and "record_party_grant"."record_id" = "inspection_attempt_files"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("inspection_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "inspection_attempt_files" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("inspection_attempt_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "inspection_attempt_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "inspection_attempt_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "inspection_attempt_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "inspection_attempt_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "inspection_attempt_files" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('inspection_attempt_files'::regclass, 'wir');
--> statement-breakpoint
-- The row says nothing and never changes.
GRANT SELECT, INSERT ON "inspection_attempt_files" TO "pm_app";
