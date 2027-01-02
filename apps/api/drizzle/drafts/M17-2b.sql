-- M17-2b: the question back on a decision and its reminders (design §3.2). Number it after M17-1a.
-- Restore: drop the four columns, the table of reminders and the two pm_timer policies and grants.
ALTER TABLE "client_decisions" ADD COLUMN "question_open_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "client_decisions" ADD COLUMN "question_cycle" integer;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD COLUMN "body" text;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD COLUMN "lang" text;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD CONSTRAINT "client_decision_updates_lang_valid" CHECK ("client_decision_updates"."lang" in ('en', 'ar'));
--> statement-breakpoint
GRANT UPDATE ("question_open_since", "question_cycle") ON "client_decisions" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "client_decision_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"offset_days" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_decision_reminders_once_uq" UNIQUE("tenant_id","decision_id","due_on","offset_days")
);
--> statement-breakpoint
ALTER TABLE "client_decision_reminders" ADD CONSTRAINT "client_decision_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "client_decision_reminders" ADD CONSTRAINT "client_decision_reminders_decision_fk" FOREIGN KEY ("tenant_id","project_id","decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "client_decision_reminders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_reminders" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_reminders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_reminders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_reminders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_reminders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decision_reminders" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decision_reminders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_reminders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_reminders"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_reminders"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_reminders"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decision_reminders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_reminders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_reminders"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_reminders"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_reminders"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decision_reminders" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decision_reminders" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decision_reminders" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decision_reminders" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_reminders"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_reminders"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_reminders"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decision_reminders" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_reminders"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_reminders"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_reminders"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decision_reminders" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_reminders"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_reminders"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_reminders"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "client_decision_reminders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('client_decision_reminders'::regclass, 'client_decision', 'decision_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "client_decision_reminders" TO "pm_app";
--> statement-breakpoint
CREATE POLICY "decision_reminder_for_tick" ON "client_decision_reminders" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);
--> statement-breakpoint
GRANT SELECT ("tenant_id", "decision_id", "due_on", "offset_days") ON "client_decision_reminders" TO "pm_timer";
--> statement-breakpoint
CREATE POLICY "decision_awaited_for_tick" ON "client_decisions" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("client_decisions"."status" = 'open');
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "owner_org_id", "addressed_org_id", "due_on", "status", "question_open_since") ON "client_decisions" TO "pm_timer";
