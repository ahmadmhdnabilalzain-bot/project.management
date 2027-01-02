-- The submitter's answers to a reviewer's questions (ADR-0014 D3).
CREATE TABLE "submittal_clarification_answers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"answer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "submittal_clarification_answers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_clarification_answers" ADD CONSTRAINT "submittal_clarification_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_clarification_answers" ADD CONSTRAINT "submittal_clarification_answers_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "submittal_clarification_answers_revision_idx" ON "submittal_clarification_answers" USING btree ("tenant_id","submittal_revision_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_clarification_answers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_clarification_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_clarification_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_clarification_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_clarification_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_clarification_answers" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_clarification_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_clarification_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_clarification_answers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_clarification_answers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_clarification_answers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_clarification_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_clarification_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_clarification_answers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_clarification_answers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_clarification_answers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_clarification_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_clarification_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_clarification_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_clarification_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_clarification_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_clarification_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_clarification_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_clarification_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_clarification_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_clarification_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_clarification_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_clarification_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_clarification_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_clarification_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_clarification_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "submittal_clarification_answers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Parts of a submittal revision: visible with it, and never moved to another one.
SELECT public.grt_declare_child_table('submittal_clarification_answers'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- An answer is evidence: written once, never changed.
GRANT SELECT, INSERT ON "submittal_clarification_answers" TO "pm_app";
