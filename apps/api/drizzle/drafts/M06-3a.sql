-- M06-3a: issued minutes of meetings, and the actions they ask of companies (design 03 sections 2.7
-- and 2.8). The draft is the issuing company's alone (PRV); what is issued is shared by record grant.
-- The history of an action and the right of its three companies to change it are here already, so
-- the life cycle (M06-4a) needs no migration of its own.
-- Rollback/restore: the tables are new and nothing references them, so DROP TABLE them and the
-- constraint "meetings_project_uq". Once minutes are issued, restore the pre-migration backup
-- instead: they are contract records.
CREATE TABLE "meeting_action_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"action_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"by_org_id" uuid NOT NULL,
	"by_user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_action_events_kind_valid" CHECK ("meeting_action_events"."kind" in ('reported_done', 'accepted', 'sent_back', 'flagged')),
	CONSTRAINT "meeting_action_events_note_length" CHECK (length("meeting_action_events"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "meeting_action_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"series_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"item_key" uuid NOT NULL,
	"text_en" text,
	"text_ar" text,
	"assignee_org_id" uuid NOT NULL,
	"for_org_id" uuid,
	"assignee_user_id" uuid,
	"assignee_name" text,
	"due_on" date NOT NULL,
	"check_org_id" uuid NOT NULL,
	"check_on" date NOT NULL,
	"has_cost" boolean NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"flagged_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "meeting_actions_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "meeting_actions_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "meeting_actions_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "meeting_actions_status_valid" CHECK ("meeting_actions"."status" in ('open', 'reported_done', 'accepted', 'sent_back')),
	CONSTRAINT "meeting_actions_check_day" CHECK ("meeting_actions"."check_on" >= "meeting_actions"."due_on"),
	CONSTRAINT "meeting_actions_has_text" CHECK (num_nonnulls("meeting_actions"."text_en", "meeting_actions"."text_ar") > 0),
	CONSTRAINT "meeting_actions_text_length" CHECK (length("meeting_actions"."text_en") <= 500 and length("meeting_actions"."text_ar") <= 500)
);
--> statement-breakpoint
ALTER TABLE "meeting_actions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_minute_attendees" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"minutes_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"person_name" text,
	"attendance" text NOT NULL,
	CONSTRAINT "meeting_minute_attendees_attendance" CHECK ("meeting_minute_attendees"."attendance" in ('present', 'absent_apologies', 'absent', 'partial', 'remote'))
);
--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_minute_drafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"items" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "meeting_minute_drafts_meeting_uq" UNIQUE("tenant_id","meeting_id")
);
--> statement-breakpoint
ALTER TABLE "meeting_minute_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_minute_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"minutes_id" uuid NOT NULL,
	"item_key" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"kind" text NOT NULL,
	"text_en" text,
	"text_ar" text,
	"decided_by_party_class" text,
	"contractual_flag" boolean NOT NULL,
	"visibility" text NOT NULL,
	"has_cost" boolean NOT NULL,
	"tagged_org_ids" uuid[] NOT NULL,
	"action_id" uuid,
	CONSTRAINT "meeting_minute_items_key_uq" UNIQUE("tenant_id","minutes_id","item_key"),
	CONSTRAINT "meeting_minute_items_kind_valid" CHECK ("meeting_minute_items"."kind" in ('note', 'decision', 'action')),
	CONSTRAINT "meeting_minute_items_visibility_valid" CHECK ("meeting_minute_items"."visibility" in ('attendees_and_tagged', 'restricted')),
	CONSTRAINT "meeting_minute_items_decided_valid" CHECK ("meeting_minute_items"."decided_by_party_class" in ('developer', 'consultant', 'contractor', 'authority')),
	CONSTRAINT "meeting_minute_items_decision_has_party" CHECK ("meeting_minute_items"."kind" <> 'decision' or "meeting_minute_items"."decided_by_party_class" is not null),
	CONSTRAINT "meeting_minute_items_has_text" CHECK (num_nonnulls("meeting_minute_items"."text_en", "meeting_minute_items"."text_ar") > 0),
	CONSTRAINT "meeting_minute_items_text_length" CHECK (length("meeting_minute_items"."text_en") <= 500 and length("meeting_minute_items"."text_ar") <= 500)
);
--> statement-breakpoint
ALTER TABLE "meeting_minute_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_minute_no_copies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"minutes_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"given_at" timestamp with time zone,
	"given_by" uuid,
	CONSTRAINT "meeting_minute_no_copies_uq" UNIQUE("tenant_id","minutes_id","organisation_id"),
	CONSTRAINT "meeting_minute_no_copies_reason" CHECK ("meeting_minute_no_copies"."reason" in ('suspended', 'left', 'not_joined'))
);
--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "meeting_minutes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"version_no" smallint NOT NULL,
	"status" text DEFAULT 'issued_for_comment' NOT NULL,
	"meeting_ref" text NOT NULL,
	"held_on" date NOT NULL,
	"title_en" text,
	"title_ar" text,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_minutes_version_uq" UNIQUE("tenant_id","meeting_id","version_no"),
	CONSTRAINT "meeting_minutes_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "meeting_minutes_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "meeting_minutes_status_valid" CHECK ("meeting_minutes"."status" in ('issued_for_comment'))
);
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_project_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD CONSTRAINT "meeting_action_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD CONSTRAINT "meeting_action_events_action_fk" FOREIGN KEY ("tenant_id","project_id","action_id","owner_org_id") REFERENCES "public"."meeting_actions"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD CONSTRAINT "meeting_action_events_parent_fk" FOREIGN KEY ("tenant_id","project_id","action_id") REFERENCES "public"."meeting_actions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_actions" ADD CONSTRAINT "meeting_actions_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id") REFERENCES "public"."meetings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" ADD CONSTRAINT "meeting_minute_attendees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" ADD CONSTRAINT "meeting_minute_attendees_minutes_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id","owner_org_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" ADD CONSTRAINT "meeting_minute_attendees_parent_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_drafts" ADD CONSTRAINT "meeting_minute_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_drafts" ADD CONSTRAINT "meeting_minute_drafts_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id") REFERENCES "public"."meetings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_items" ADD CONSTRAINT "meeting_minute_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_items" ADD CONSTRAINT "meeting_minute_items_minutes_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id","owner_org_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" ADD CONSTRAINT "meeting_minute_no_copies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" ADD CONSTRAINT "meeting_minute_no_copies_minutes_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id","owner_org_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" ADD CONSTRAINT "meeting_minute_no_copies_parent_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id") REFERENCES "public"."meetings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "meeting_action_events_record_idx" ON "meeting_action_events" USING btree ("tenant_id","action_id","at");
--> statement-breakpoint
CREATE INDEX "meeting_actions_series_idx" ON "meeting_actions" USING btree ("tenant_id","project_id","series_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_action_events" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_action_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_action_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_action_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_action_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_action_events" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_action_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_action_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_action_events"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_action_events"."project_id"
        and "record_party_grant"."record_type" = 'meeting_action'
        and "record_party_grant"."record_id" = "meeting_action_events"."action_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_action_events"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_action_events"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_action_events"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_action_events"."project_id"
        and "record_party_grant"."record_type" = 'meeting_action'
        and "record_party_grant"."record_id" = "meeting_action_events"."action_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_action_events" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_action_events" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_action_events" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_action_events_party_inserter" ON "meeting_action_events" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_action_events"."by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from meeting_actions a where a.tenant_id = "meeting_action_events"."tenant_id" and a.id = "meeting_action_events"."action_id" and nullif(current_setting('app.party_org_id', true), '')::uuid = any(array[a.owner_org_id, a.assignee_org_id, a.check_org_id])));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_actions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_actions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_actions"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_actions"."project_id"
        and "record_party_grant"."record_type" = 'meeting_action'
        and "record_party_grant"."record_id" = "meeting_actions"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meeting_actions" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meeting_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_actions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_actions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_actions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_actions_raiser_inserter" ON "meeting_actions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_actions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_actions_party_updater" ON "meeting_actions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (nullif(current_setting('app.party_org_id', true), '')::uuid = any(array["meeting_actions"."owner_org_id", "meeting_actions"."assignee_org_id", "meeting_actions"."check_org_id"]));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minute_attendees" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minute_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minute_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_minute_attendees" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minute_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_attendees"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_attendees"."project_id"
        and "record_party_grant"."record_type" = 'meeting_minutes'
        and "record_party_grant"."record_id" = "meeting_minute_attendees"."minutes_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_minute_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_attendees"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_attendees"."project_id"
        and "record_party_grant"."record_type" = 'meeting_minutes'
        and "record_party_grant"."record_id" = "meeting_minute_attendees"."minutes_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_minute_attendees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_minute_attendees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_minute_attendees" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_minute_attendees_chair_inserter" ON "meeting_minute_attendees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_minute_attendees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_minute_attendees_chair_updater" ON "meeting_minute_attendees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_minute_attendees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minute_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minute_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minute_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "meeting_minute_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minute_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("meeting_minute_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minute_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minute_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minute_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_minute_items" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minute_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_items"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_items"."project_id"
        and "record_party_grant"."record_type" = 'minutes_item'
        and "record_party_grant"."record_id" = "meeting_minute_items"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_minute_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meeting_minute_items" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meeting_minute_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_minute_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_minute_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_minute_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_minute_items_chair_inserter" ON "meeting_minute_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_minute_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_minute_items_chair_updater" ON "meeting_minute_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_minute_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minute_no_copies" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minute_no_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_no_copies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minute_no_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_no_copies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minute_no_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_no_copies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_no_copies"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_no_copies"."project_id"
        and "record_party_grant"."record_type" = 'meeting_minutes'
        and "record_party_grant"."record_id" = "meeting_minute_no_copies"."minutes_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_minute_no_copies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_no_copies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_no_copies"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_no_copies"."project_id"
        and "record_party_grant"."record_type" = 'meeting_minutes'
        and "record_party_grant"."record_id" = "meeting_minute_no_copies"."minutes_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_minute_no_copies_chair_inserter" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_minute_no_copies"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_minute_no_copies_chair_updater" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_minute_no_copies"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_minute_no_copies_chair_reader" ON "meeting_minute_no_copies" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("meeting_minute_no_copies"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minutes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minutes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minutes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minutes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minutes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_minutes" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minutes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minutes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minutes"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minutes"."project_id"
        and "record_party_grant"."record_type" = 'meeting_minutes'
        and "record_party_grant"."record_id" = "meeting_minutes"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_minutes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minutes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meeting_minutes" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meeting_minutes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minutes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_minutes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_minutes" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_minutes" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_minutes_chair_inserter" ON "meeting_minutes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_minutes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_minutes_chair_updater" ON "meeting_minutes" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_minutes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "meeting_minute_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "meeting_minute_drafts_bump_row_version" BEFORE UPDATE ON "meeting_minute_drafts"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minute_drafts" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("items", "updated_by", "updated_at") ON "meeting_minute_drafts" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_minutes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meeting_minutes'::regclass, 'meeting_minutes');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minutes" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('meeting_minute_attendees'::regclass, 'meeting_minutes', 'minutes_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minute_attendees" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('meeting_minute_no_copies'::regclass, 'meeting_minutes', 'minutes_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minute_no_copies" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("given_at", "given_by") ON "meeting_minute_no_copies" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_minute_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meeting_minute_items'::regclass, 'minutes_item');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minute_items" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_actions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meeting_actions'::regclass, 'meeting_action');
--> statement-breakpoint
CREATE TRIGGER "meeting_actions_bump_row_version" BEFORE UPDATE ON "meeting_actions"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_actions" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "flagged_at", "updated_at") ON "meeting_actions" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_action_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('meeting_action_events'::regclass, 'meeting_action', 'action_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_action_events" TO "pm_app";
