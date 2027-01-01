-- The history of the dates of a submittal and the notices of a late one (design
-- `specified-against-submitted.md` section 3). The dates on a revision are unchanged: they stay as
-- first given. Rollback: drop the two tables and the two `*_for_overdue_tick` policies with their
-- grants and the update of `fire_at`; no existing column or row changes.
CREATE TABLE "submittal_date_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"date_before" date NOT NULL,
	"date_after" date NOT NULL,
	"reason" text,
	"by_user_id" uuid NOT NULL,
	"by_org_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_date_events_seq_uq" UNIQUE("tenant_id","revision_id","seq"),
	CONSTRAINT "submittal_date_events_kind_valid" CHECK ("submittal_date_events"."kind" in ('review_due_set', 'resubmit_by_set', 'extension_requested', 'extension_granted', 'extension_refused')),
	CONSTRAINT "submittal_date_events_later" CHECK ("submittal_date_events"."date_after" > "submittal_date_events"."date_before"),
	CONSTRAINT "submittal_date_events_reason_given" CHECK ("submittal_date_events"."kind" = 'extension_granted' or coalesce(btrim("submittal_date_events"."reason"), '') <> ''),
	CONSTRAINT "submittal_date_events_side" CHECK (("submittal_date_events"."kind" = 'extension_requested') = ("submittal_date_events"."by_org_id" = "submittal_date_events"."owner_org_id"))
);
--> statement-breakpoint
ALTER TABLE "submittal_date_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittal_date_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"week_no" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_date_notices_once_uq" UNIQUE("tenant_id","revision_id","due_on","week_no")
);
--> statement-breakpoint
ALTER TABLE "submittal_date_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_date_events" ADD CONSTRAINT "submittal_date_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_events" ADD CONSTRAINT "submittal_date_events_owner_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_events" ADD CONSTRAINT "submittal_date_events_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_events" ADD CONSTRAINT "submittal_date_events_by_user_fk" FOREIGN KEY ("tenant_id","by_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_events" ADD CONSTRAINT "submittal_date_events_by_org_fk" FOREIGN KEY ("tenant_id","by_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_notices" ADD CONSTRAINT "submittal_date_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_date_notices" ADD CONSTRAINT "submittal_date_notices_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Only a policy and a grant change on these two; the line says which tables the draft alters.
ALTER TABLE "submittal_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "revision_for_overdue_tick" ON "submittal_revisions" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("submittal_revisions"."state" not in ('draft', 'discarded'));--> statement-breakpoint
CREATE POLICY "submittal_for_overdue_tick" ON "submittals" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("submittals"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_date_events" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_date_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_date_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_date_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_date_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_date_events" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_date_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_date_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_date_events"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_date_events"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_date_events"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_date_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_date_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_date_events"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_date_events"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_date_events"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_date_events" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_date_events" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_date_events" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_date_events" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_events"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_events"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_events"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_date_events" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_events"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_events"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_events"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_date_events" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_events"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_events"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_events"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "written_as_own_company" ON "submittal_date_events" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("submittal_date_events"."by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "date_event_for_tick" ON "submittal_date_events" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_date_notices" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_date_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_date_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_date_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_date_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_date_notices" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_date_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_date_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_date_notices"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_date_notices"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_date_notices"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_date_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_date_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_date_notices"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_date_notices"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_date_notices"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_date_notices" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_date_notices" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_date_notices" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_date_notices" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_notices"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_notices"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_notices"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_date_notices" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_notices"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_notices"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_notices"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_date_notices" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_date_notices"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_date_notices"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_date_notices"."revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "date_notice_for_tick" ON "submittal_date_notices" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);
--> statement-breakpoint
ALTER TABLE "submittal_date_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_date_events'::regclass, 'submittal_revision', 'revision_id');--> statement-breakpoint
ALTER TABLE "submittal_date_notices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_date_notices'::regclass, 'submittal_revision', 'revision_id');--> statement-breakpoint
-- History is added to and never changed: no UPDATE and no DELETE for anybody but the owner.
GRANT SELECT, INSERT ON "submittal_date_events" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "submittal_date_notices" TO "pm_app";--> statement-breakpoint
-- The job lists what is late: ids and dates, and no title, reason or person.
GRANT SELECT ("id", "tenant_id", "project_id", "submittal_id", "owner_org_id", "revision_no", "state", "resubmission_due_on", "created_at") ON "submittal_revisions" TO "pm_timer";--> statement-breakpoint
GRANT SELECT ("id", "deleted_at", "withdrawn_at") ON "submittals" TO "pm_timer";--> statement-breakpoint
GRANT SELECT ("revision_id", "kind", "seq", "date_after") ON "submittal_date_events" TO "pm_timer";--> statement-breakpoint
GRANT SELECT ("revision_id", "due_on", "week_no") ON "submittal_date_notices" TO "pm_timer";--> statement-breakpoint
-- A later due date moves the timers a step already has (engine request E-1).
GRANT UPDATE ("fire_at") ON "workflow_timer", "grt_workflow_timer", "con_workflow_timer" TO "pm_app";
