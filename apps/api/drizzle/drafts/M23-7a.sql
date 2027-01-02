-- M23-7a: a named checker and the recorded checks of an action (design specified-against-submitted 5.2).
-- Going back: older code ignores the new table and columns, so drop them only when no check has
-- been recorded. It does not know the status `cancelled` or the steps `changed` and `cancelled`,
-- and reads a cancelled action as unfinished work: once an action has been assigned in a running
-- meeting, going back means restoring the backup.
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
ALTER TABLE "meeting_actions" ADD COLUMN "line_check_on" date;--> statement-breakpoint
GRANT UPDATE ("check_on", "line_check_on") ON "meeting_actions" TO "pm_app";
--> statement-breakpoint
-- "Assign now": an action may be live before its minutes are issued. Issuing confirms it, changes
-- it, or cancels it, so the raiser writes the wording and a cancelled state and two steps exist.
ALTER TABLE "meeting_actions" DROP CONSTRAINT "meeting_actions_status_valid";--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_status_valid" CHECK ("meeting_actions"."status" in ('open', 'reported_done', 'accepted', 'sent_back', 'cancelled'));--> statement-breakpoint
ALTER TABLE "meeting_action_events" DROP CONSTRAINT "meeting_action_events_kind_valid";--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD CONSTRAINT "meeting_action_events_kind_valid" CHECK ("meeting_action_events"."kind" in ('reported_done', 'accepted', 'sent_back', 'flagged', 'changed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD COLUMN "changes" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_actions_live_line_uq" ON "meeting_actions" USING btree ("tenant_id","meeting_id","item_key") WHERE "meeting_actions"."status" <> 'cancelled';--> statement-breakpoint
-- The three parties update a row; what was asked, of whom and by when is the raiser's to change.
CREATE FUNCTION "meeting_actions_wording_by_raiser"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (NEW.text_en, NEW.text_ar, NEW.due_on, NEW.assignee_user_id, NEW.assignee_name,
      NEW.checker_user_id, NEW.has_cost)
     IS DISTINCT FROM
     (OLD.text_en, OLD.text_ar, OLD.due_on, OLD.assignee_user_id, OLD.assignee_name,
      OLD.checker_user_id, OLD.has_cost)
     -- The application always writes as a company; repair by the schema owner names none.
     AND nullif(current_setting('app.party_org_id', true), '')::uuid <> OLD.owner_org_id
  THEN
    RAISE EXCEPTION 'only the company that raised an action changes what it asks'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'meeting_actions_wording_by_raiser';
  END IF;
  IF OLD.status = 'accepted'
     AND nullif(current_setting('app.party_org_id', true), '') IS NOT NULL
     AND (NEW.text_en, NEW.text_ar, NEW.due_on, NEW.assignee_user_id)
         IS DISTINCT FROM (OLD.text_en, OLD.text_ar, OLD.due_on, OLD.assignee_user_id)
  THEN
    RAISE EXCEPTION 'what was accepted is not rewritten'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'meeting_actions_accepted_wording';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "meeting_actions_wording_by_raiser" BEFORE UPDATE ON "meeting_actions"
  FOR EACH ROW EXECUTE FUNCTION "meeting_actions_wording_by_raiser"();--> statement-breakpoint
GRANT UPDATE ("text_en", "text_ar", "due_on", "assignee_user_id", "assignee_name", "checker_user_id", "has_cost") ON "meeting_actions" TO "pm_app";
