-- M06-2a part 1: meeting series, meetings, agenda items, invitees and attendees (design 03
-- sections 2.5 and 2.6), class GRT.
-- Rollback/restore: the tables are new and nothing references them, so DROP TABLE them. Once
-- meetings are stored, restore the pre-migration backup instead: they are contract records.
CREATE TABLE "agenda_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"title_en" text,
	"title_ar" text,
	"time_min" smallint,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "agenda_items_seq_uq" UNIQUE("tenant_id","meeting_id","seq"),
	CONSTRAINT "agenda_items_source_valid" CHECK ("agenda_items"."source" in ('auto', 'manual', 'carried_forward')),
	CONSTRAINT "agenda_items_has_title" CHECK (num_nonnulls("agenda_items"."title_en", "agenda_items"."title_ar") > 0),
	CONSTRAINT "agenda_items_text_length" CHECK (length("agenda_items"."title_en") <= 200 and length("agenda_items"."title_ar") <= 200)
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
	CONSTRAINT "meetings_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "meetings_status_valid" CHECK ("meetings"."status" in ('scheduled', 'agenda_issued', 'in_progress', 'held', 'cancelled')),
	CONSTRAINT "meetings_cancel_has_reason" CHECK (("meetings"."status" = 'cancelled') = ("meetings"."cancel_reason" is not null)),
	CONSTRAINT "meetings_held_has_time" CHECK (("meetings"."status" = 'held') = ("meetings"."held_at" is not null)),
	CONSTRAINT "meetings_text_length" CHECK (length("meetings"."cancel_reason") <= 500 and length("meetings"."venue_text") <= 500 and length("meetings"."online_link") <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_occurrence_uq" ON "meetings" USING btree ("tenant_id","series_id","occurrence_date") WHERE "meetings"."status" <> 'cancelled';
--> statement-breakpoint
ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_meeting_fk" FOREIGN KEY ("tenant_id","project_id","meeting_id","owner_org_id") REFERENCES "public"."meetings"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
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
CREATE POLICY "grt_record_grant" ON "agenda_items" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("agenda_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "agenda_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "agenda_items"."tenant_id"
        and "record_party_grant"."project_id" = "agenda_items"."project_id"
        and "record_party_grant"."record_type" = 'agenda_item'
        and "record_party_grant"."record_id" = "agenda_items"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("agenda_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "agenda_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "agenda_items" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("agenda_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "agenda_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "agenda_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "agenda_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "agenda_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "agenda_items_chair_inserter" ON "agenda_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("agenda_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "agenda_items_chair_updater" ON "agenda_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("agenda_items"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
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
ALTER TABLE "agenda_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('agenda_items'::regclass, 'agenda_item');
--> statement-breakpoint
CREATE TRIGGER "agenda_items_bump_row_version" BEFORE UPDATE ON "agenda_items"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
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
GRANT UPDATE ("seq", "title_en", "title_ar", "time_min", "updated_at", "updated_by") ON "agenda_items" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "meeting_series_invitees" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "meeting_attendees" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("attendance", "recorded_by", "recorded_at", "role_label") ON "meeting_attendees" TO "pm_app";
