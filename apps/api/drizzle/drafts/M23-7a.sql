-- M23-7a: a named checker and the recorded checks of an action (design specified-against-submitted 5.2).
-- Additive only: one insert-only table and one nullable column. Older code ignores both, so going
-- back is a redeploy; drop the table and column only when no check has been recorded.
CREATE TABLE "action_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"action_id" uuid NOT NULL,
	"meeting_id" uuid,
	"check_date" date NOT NULL,
	"result" text NOT NULL,
	"note" text,
	"next_check_on" date,
	"by_org_id" uuid NOT NULL,
	"by_user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_checks_result_valid" CHECK ("action_checks"."result" in ('done', 'not_done', 'partly')),
	CONSTRAINT "action_checks_next_only_when_not_done" CHECK ("action_checks"."next_check_on" is null or "action_checks"."result" <> 'done'),
	CONSTRAINT "action_checks_note_length" CHECK (length("action_checks"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "action_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD COLUMN "checker_user_id" uuid;--> statement-breakpoint
ALTER TABLE "action_checks" ADD CONSTRAINT "action_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_checks" ADD CONSTRAINT "action_checks_action_fk" FOREIGN KEY ("tenant_id","project_id","action_id","owner_org_id") REFERENCES "public"."meeting_actions"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_checks" ADD CONSTRAINT "action_checks_parent_fk" FOREIGN KEY ("tenant_id","project_id","action_id") REFERENCES "public"."meeting_actions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_checks" ADD CONSTRAINT "action_checks_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id") REFERENCES "public"."meetings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "action_checks_record_idx" ON "action_checks" USING btree ("tenant_id","action_id","at");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "action_checks" AS PERMISSIVE FOR ALL TO "pm_app" USING ("action_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "action_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("action_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "action_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "action_checks" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("action_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "action_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "action_checks"."tenant_id"
        and "record_party_grant"."project_id" = "action_checks"."project_id"
        and "record_party_grant"."record_type" = 'meeting_action'
        and "record_party_grant"."record_id" = "action_checks"."action_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("action_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "action_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "action_checks"."tenant_id"
        and "record_party_grant"."project_id" = "action_checks"."project_id"
        and "record_party_grant"."record_type" = 'meeting_action'
        and "record_party_grant"."record_id" = "action_checks"."action_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "action_checks" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "action_checks" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "action_checks" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "action_checks_checker_inserter" ON "action_checks" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("action_checks"."by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from meeting_actions a where a.tenant_id = "action_checks"."tenant_id" and a.id = "action_checks"."action_id" and a.check_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
ALTER TABLE "action_checks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('action_checks'::regclass, 'meeting_action', 'action_id');--> statement-breakpoint
-- A check is added and never changed or removed.
GRANT SELECT, INSERT ON "action_checks" TO "pm_app";--> statement-breakpoint
-- A check may name the next day to look.
GRANT UPDATE ("check_on") ON "meeting_actions" TO "pm_app";
