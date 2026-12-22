-- M06-2a part 1: meeting series, meetings, agenda items, invitees and attendees (design 03
-- sections 2.5 and 2.6), class GRT.
-- Rollback/restore: the tables are new and nothing references them, so DROP TABLE them. Once
-- meetings are stored, restore the pre-migration backup instead: they are contract records.
CREATE TABLE "meeting_agenda_drafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"title_en" text,
	"title_ar" text,
	"time_min" smallint,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"meeting_id" uuid NOT NULL,
	CONSTRAINT "meeting_agenda_drafts_seq_uq" UNIQUE("tenant_id","meeting_id","seq"),
	CONSTRAINT "meeting_agenda_drafts_source_valid" CHECK ("meeting_agenda_drafts"."source" in ('auto', 'manual', 'carried_forward')),
	CONSTRAINT "meeting_agenda_drafts_has_title" CHECK (num_nonnulls("meeting_agenda_drafts"."title_en", "meeting_agenda_drafts"."title_ar") > 0),
	CONSTRAINT "meeting_agenda_drafts_text_length" CHECK (length("meeting_agenda_drafts"."title_en") <= 200 and length("meeting_agenda_drafts"."title_ar") <= 200)
);
--> statement-breakpoint
CREATE TABLE "meeting_attendees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"record_type" text DEFAULT 'meeting' NOT NULL,
	"record_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"user_id" uuid,
	"role_label" text,
	"attendance" text,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone,
	CONSTRAINT "meeting_attendees_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","record_id","organisation_id","user_id"),
	CONSTRAINT "meeting_attendees_record_type" CHECK ("meeting_attendees"."record_type" = 'meeting'),
	CONSTRAINT "meeting_attendees_attendance_valid" CHECK ("meeting_attendees"."attendance" in ('present', 'absent_apologies', 'absent', 'partial', 'remote')),
	CONSTRAINT "meeting_attendees_role_length" CHECK (length("meeting_attendees"."role_label") <= 100)
);
--> statement-breakpoint
CREATE TABLE "meeting_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"code" text NOT NULL,
	"numbering_prefix" text NOT NULL,
	"type" text NOT NULL,
	"title_en" text,
	"title_ar" text,
	"recurrence_rrule" text,
	"first_date" date NOT NULL,
	"default_time" time NOT NULL,
	"duration_min" smallint NOT NULL,
	"venue_text" text,
	"online_link" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "meeting_series_code_uq" UNIQUE("tenant_id","project_id","owner_org_id","code"),
	CONSTRAINT "meeting_series_prefix_uq" UNIQUE("tenant_id","project_id","numbering_prefix"),
	CONSTRAINT "meeting_series_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "meeting_series_code_valid" CHECK ("meeting_series"."code" ~ '^[A-Z][A-Z0-9]{0,6}$'),
	CONSTRAINT "meeting_series_type_valid" CHECK ("meeting_series"."type" in ('weekly_progress', 'technical_coordination', 'hse', 'client_developer', 'custom')),
	CONSTRAINT "meeting_series_status_valid" CHECK ("meeting_series"."status" in ('active', 'ended')),
	CONSTRAINT "meeting_series_has_title" CHECK (num_nonnulls("meeting_series"."title_en", "meeting_series"."title_ar") > 0),
	CONSTRAINT "meeting_series_text_length" CHECK (length("meeting_series"."title_en") <= 200 and length("meeting_series"."title_ar") <= 200 and length("meeting_series"."venue_text") <= 500 and length("meeting_series"."online_link") <= 500 and length("meeting_series"."recurrence_rrule") <= 40),
	CONSTRAINT "meeting_series_duration_valid" CHECK ("meeting_series"."duration_min" between 5 and 720)
);
--> statement-breakpoint
CREATE TABLE "meeting_series_invitees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"record_type" text DEFAULT 'meeting_series' NOT NULL,
	"record_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"user_id" uuid,
	"role_label" text,
	CONSTRAINT "meeting_series_invitees_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","record_id","organisation_id","user_id"),
	CONSTRAINT "meeting_series_invitees_record_type" CHECK ("meeting_series_invitees"."record_type" = 'meeting_series'),
	CONSTRAINT "meeting_series_invitees_role_length" CHECK (length("meeting_series_invitees"."role_label") <= 100)
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"sequence_no" integer NOT NULL,
	"ref" text NOT NULL,
	"occurrence_date" date NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"cancel_reason" text,
	"needs_move" boolean DEFAULT false NOT NULL,
	"venue_text" text,
	"online_link" text,
	"held_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "meetings_sequence_uq" UNIQUE("tenant_id","series_id","sequence_no"),
	CONSTRAINT "meetings_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "meetings_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "meetings_status_valid" CHECK ("meetings"."status" in ('scheduled', 'agenda_issued', 'in_progress', 'held', 'cancelled')),
	CONSTRAINT "meetings_cancel_has_reason" CHECK (("meetings"."status" = 'cancelled') = ("meetings"."cancel_reason" is not null)),
	CONSTRAINT "meetings_held_has_time" CHECK (("meetings"."status" = 'held') = ("meetings"."held_at" is not null)),
	CONSTRAINT "meetings_text_length" CHECK (length("meetings"."cancel_reason") <= 500 and length("meetings"."venue_text") <= 500 and length("meetings"."online_link") <= 500)
);
--> statement-breakpoint
CREATE TABLE "agenda_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"title_en" text,
	"title_ar" text,
	"time_min" smallint,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"record_type" text DEFAULT 'meeting' NOT NULL,
	"record_id" uuid NOT NULL,
	CONSTRAINT "agenda_items_seq_uq" UNIQUE("tenant_id","record_id","seq"),
	CONSTRAINT "agenda_items_record_type" CHECK ("agenda_items"."record_type" = 'meeting'),
	CONSTRAINT "agenda_items_source_valid" CHECK ("agenda_items"."source" in ('auto', 'manual', 'carried_forward')),
	CONSTRAINT "agenda_items_has_title" CHECK (num_nonnulls("agenda_items"."title_en", "agenda_items"."title_ar") > 0),
	CONSTRAINT "agenda_items_text_length" CHECK (length("agenda_items"."title_en") <= 200 and length("agenda_items"."title_ar") <= 200)
);
--> statement-breakpoint
CREATE INDEX "meeting_attendees_person_idx" ON "meeting_attendees" USING btree ("tenant_id","project_id","organisation_id","user_id");
--> statement-breakpoint
CREATE INDEX "meetings_list_idx" ON "meetings" USING btree ("tenant_id","project_id","scheduled_at","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_occurrence_uq" ON "meetings" USING btree ("tenant_id","series_id","occurrence_date") WHERE "meetings"."status" <> 'cancelled';
--> statement-breakpoint
ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_meeting_fk" FOREIGN KEY ("tenant_id","project_id","record_id","owner_org_id") REFERENCES "public"."meetings"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_agenda_drafts" ADD CONSTRAINT "meeting_agenda_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_agenda_drafts" ADD CONSTRAINT "meeting_agenda_drafts_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id","owner_org_id") REFERENCES "public"."meetings"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_meeting_fk" FOREIGN KEY ("tenant_id","project_id","record_id","owner_org_id") REFERENCES "public"."meetings"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_org_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ADD CONSTRAINT "meeting_series_invitees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ADD CONSTRAINT "meeting_series_invitees_series_fk" FOREIGN KEY ("tenant_id","project_id","record_id","owner_org_id") REFERENCES "public"."meeting_series"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ADD CONSTRAINT "meeting_series_invitees_org_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ADD CONSTRAINT "meeting_series_invitees_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_series_fk" FOREIGN KEY ("tenant_id","project_id","series_id","owner_org_id") REFERENCES "public"."meeting_series"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agenda_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_agenda_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_series" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meetings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "agenda_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("agenda_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "agenda_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("agenda_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "agenda_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "agenda_items" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "agenda_items"."tenant_id" and g.record_type = "agenda_items"."record_type" and g.record_id = "agenda_items"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "agenda_items"."tenant_id" and g.record_type = "agenda_items"."record_type" and g.record_id = "agenda_items"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "agenda_items_chair_inserter" ON "agenda_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("agenda_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "agenda_items_chair_updater" ON "agenda_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("agenda_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "agenda_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "agenda_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "agenda_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "agenda_items_chair_remover" ON "agenda_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("agenda_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_agenda_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_agenda_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_agenda_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_agenda_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_agenda_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "meeting_agenda_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_agenda_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("meeting_agenda_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_attendees" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_attendees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_attendees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_attendees" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_attendees"."tenant_id" and g.record_type = "meeting_attendees"."record_type" and g.record_id = "meeting_attendees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_attendees"."tenant_id" and g.record_type = "meeting_attendees"."record_type" and g.record_id = "meeting_attendees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "meeting_attendees_chair_inserter" ON "meeting_attendees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_attendees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_attendees_chair_updater" ON "meeting_attendees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_attendees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_attendees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_attendees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_attendees" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_attendees_chair_remover" ON "meeting_attendees" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("meeting_attendees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_series" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_series"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_series"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_series" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_series"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_series"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_series"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_series"."project_id"
        and "record_party_grant"."record_type" = 'meeting_series'
        and "record_party_grant"."record_id" = "meeting_series"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_series"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meeting_series" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meeting_series"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_series" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_series" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_series" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_series_chair_inserter" ON "meeting_series" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_series"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_series_chair_updater" ON "meeting_series" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_series"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_series_invitees" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_series_invitees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series_invitees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_series_invitees"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_series_invitees"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_series_invitees" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series_invitees"."tenant_id" and g.record_type = "meeting_series_invitees"."record_type" and g.record_id = "meeting_series_invitees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series_invitees"."tenant_id" and g.record_type = "meeting_series_invitees"."record_type" and g.record_id = "meeting_series_invitees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "meeting_series_invitees_chair_inserter" ON "meeting_series_invitees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_series_invitees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meeting_series_invitees_chair_updater" ON "meeting_series_invitees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_series_invitees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_series_invitees" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_series_invitees" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_series_invitees" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_series_invitees_chair_remover" ON "meeting_series_invitees" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("meeting_series_invitees"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meetings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meetings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meetings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meetings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meetings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meetings" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meetings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meetings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meetings"."tenant_id"
        and "record_party_grant"."project_id" = "meetings"."project_id"
        and "record_party_grant"."record_type" = 'meeting'
        and "record_party_grant"."record_id" = "meetings"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meetings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meetings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meetings" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meetings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meetings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meetings" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meetings" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meetings" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meetings_chair_inserter" ON "meetings" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meetings"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "meetings_chair_updater" ON "meetings" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meetings"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "meeting_series" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meeting_series'::regclass, 'meeting_series');
--> statement-breakpoint
CREATE TRIGGER "meeting_series_bump_row_version" BEFORE UPDATE ON "meeting_series"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_series" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meetings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meetings'::regclass, 'meeting');
--> statement-breakpoint
CREATE TRIGGER "meetings_bump_row_version" BEFORE UPDATE ON "meetings"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "meetings" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_agenda_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_agenda_drafts" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "agenda_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "agenda_items" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_attendees" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT UPDATE ("title_en", "title_ar", "recurrence_rrule", "default_time", "duration_min", "venue_text", "online_link", "status", "updated_at", "updated_by") ON "meeting_series" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("occurrence_date", "scheduled_at", "status", "cancel_reason", "needs_move", "venue_text", "online_link", "held_at", "updated_at", "updated_by") ON "meetings" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "meeting_series_invitees" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "meeting_attendees" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("attendance", "recorded_by", "recorded_at", "role_label") ON "meeting_attendees" TO "pm_app";
--> statement-breakpoint
-- The company's short code on a project (leader ruling in the review of M06-2a). One per
-- organisation and project, unique in the project, proposed from the name, frozen once printed.
ALTER TABLE "participants" ADD COLUMN "short_code" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "short_code_used_at" timestamp with time zone;
--> statement-breakpoint
CREATE FUNCTION "participants_short_code"() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_own text;
	v_used timestamptz;
	v_base text;
	v_candidate text;
	v_n integer := 1;
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF OLD.short_code_used_at IS NOT NULL THEN
			NEW.short_code_used_at := OLD.short_code_used_at;
			IF NEW.short_code IS DISTINCT FROM OLD.short_code THEN
				RAISE EXCEPTION 'the short code is printed on a number and cannot change'
					USING ERRCODE = 'check_violation', CONSTRAINT = 'participants_short_code_frozen';
			END IF;
		END IF;
		IF NEW.short_code IS NOT DISTINCT FROM OLD.short_code AND OLD.short_code <> '' THEN
			RETURN NEW;
		END IF;
	END IF;
	-- One writer of codes per project, so two companies cannot take the same one.
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.shortcode:' || NEW.tenant_id::text || ':' || NEW.project_id::text, 0));
	IF TG_OP = 'INSERT' THEN
		SELECT p.short_code, p.short_code_used_at INTO v_own, v_used
		FROM public.participants p
		WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
			AND p.organisation_id = NEW.organisation_id AND p.short_code <> ''
		ORDER BY p.short_code_used_at NULLS LAST LIMIT 1;
		IF v_own IS NOT NULL THEN
			IF NEW.short_code NOT IN ('', v_own) THEN
				RAISE EXCEPTION 'the organisation already has a short code on this project'
					USING ERRCODE = 'unique_violation', CONSTRAINT = 'participants_short_code_uq';
			END IF;
			NEW.short_code := v_own;
			NEW.short_code_used_at := v_used;
			RETURN NEW;
		END IF;
	END IF;
	IF NEW.short_code = '' THEN
		-- The initials of the name, its first letters when that gives one only, and a number on a clash.
		SELECT string_agg(left(w.word, 1), '' ORDER BY w.n), string_agg(w.word, '' ORDER BY w.n)
		INTO v_base, v_candidate
		FROM public.organisations o,
			regexp_split_to_table(regexp_replace(
				-- Accents are folded first: the letter stays and only its mark goes.
				regexp_replace(normalize(upper(o.legal_name_en), NFD), '[\u0300-\u036f]', '', 'g'),
				'[^A-Z0-9 ]+', ' ', 'g'), ' +')
				WITH ORDINALITY AS w(word, n)
		WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.organisation_id
			AND w.word NOT IN ('', 'LLC', 'LTD', 'AND', 'THE', 'CO', 'FZE', 'FZCO', 'PJSC');
		IF coalesce(length(v_base), 0) < 2 THEN
			v_base := left(coalesce(v_candidate, ''), 3);
		END IF;
		v_base := left(CASE WHEN length(v_base) < 2 THEN 'CO' ELSE v_base END, 6);
		v_candidate := v_base;
		WHILE EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
				AND p.short_code = v_candidate AND p.organisation_id <> NEW.organisation_id
		) LOOP
			v_n := v_n + 1;
			v_candidate := left(v_base, 6 - length(v_n::text)) || v_n::text;
		END LOOP;
		NEW.short_code := v_candidate;
	ELSIF EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
			AND p.short_code = NEW.short_code AND p.organisation_id <> NEW.organisation_id
	) THEN
		RAISE EXCEPTION 'the short code belongs to another organisation on this project'
			USING ERRCODE = 'unique_violation', CONSTRAINT = 'participants_short_code_uq';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- A change on one appointment is a change of the organisation's code on the project.
CREATE FUNCTION "participants_short_code_spread"() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	UPDATE public.participants p SET short_code = NEW.short_code
	WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
		AND p.organisation_id = NEW.organisation_id AND p.short_code <> NEW.short_code;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "participants_short_code" BEFORE INSERT OR UPDATE ON "participants"
  FOR EACH ROW EXECUTE FUNCTION "participants_short_code"();
--> statement-breakpoint
CREATE TRIGGER "participants_short_code_spread" AFTER UPDATE ON "participants"
  FOR EACH ROW WHEN (OLD.short_code <> '' AND NEW.short_code IS DISTINCT FROM OLD.short_code)
  EXECUTE FUNCTION "participants_short_code_spread"();
--> statement-breakpoint
-- Existing rows get a proposed code. FORCE row security would hide every row from this role.
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "organisations" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
	r record;
BEGIN
	FOR r IN SELECT id FROM public.participants ORDER BY created_at, id LOOP
		UPDATE public.participants SET short_code = short_code WHERE id = r.id;
	END LOOP;
END;
$$;
--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "organisations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_short_code_shape" CHECK ("participants"."short_code" ~ '^[A-Z0-9]{2,6}$');
