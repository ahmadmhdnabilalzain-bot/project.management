CREATE TABLE "induction_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"result" text NOT NULL,
	"valid_until" date,
	"corrects_id" uuid,
	"reason" text,
	"assurance" text DEFAULT 'presenter_asserted' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "induction_results_entry_uq" UNIQUE("tenant_id","session_id","worker_id","id"),
	CONSTRAINT "induction_results_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "induction_results_correction_reason" CHECK (("induction_results"."corrects_id" is null) = ("induction_results"."reason" is null)),
	CONSTRAINT "induction_results_result_valid" CHECK ("induction_results"."result" in ('passed', 'failed', 'attended')),
	CONSTRAINT "induction_results_assurance_valid" CHECK ("induction_results"."assurance" in ('presenter_asserted')),
	CONSTRAINT "induction_results_validity" CHECK (("induction_results"."result" = 'passed') = ("induction_results"."valid_until" is not null))
);
--> statement-breakpoint
ALTER TABLE "induction_results" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "induction_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"language" text NOT NULL,
	"held_on" date NOT NULL,
	"location_node_id" uuid,
	"presenter_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"content_version" integer NOT NULL,
	"result_count" integer DEFAULT 0 NOT NULL,
	"valid_for_days" integer NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	CONSTRAINT "induction_sessions_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "induction_sessions_language_valid" CHECK ("induction_sessions"."language" in ('en', 'ar')),
	CONSTRAINT "induction_sessions_validity" CHECK ("induction_sessions"."valid_for_days" between 1 and 1825),
	CONSTRAINT "induction_sessions_status_valid" CHECK ("induction_sessions"."status" in ('planned', 'closed'))
);
--> statement-breakpoint
ALTER TABLE "induction_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "person_induction_state" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"ok" boolean NOT NULL,
	"valid_until" date,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "person_induction_state_person_uq" UNIQUE("tenant_id","project_id","worker_id"),
	CONSTRAINT "person_induction_state_project_uq" UNIQUE("tenant_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "person_induction_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tbt_attendance" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"assurance" text DEFAULT 'presenter_asserted' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tbt_attendance_person_uq" UNIQUE("tenant_id","session_id","worker_id"),
	CONSTRAINT "tbt_attendance_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "tbt_attendance_assurance_valid" CHECK ("tbt_attendance"."assurance" in ('presenter_asserted'))
);
--> statement-breakpoint
ALTER TABLE "tbt_attendance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tbt_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"language" text NOT NULL,
	"held_on" date NOT NULL,
	"location_node_id" uuid,
	"presenter_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"topic_id" uuid NOT NULL,
	"attendee_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	CONSTRAINT "tbt_sessions_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "tbt_sessions_status_valid" CHECK ("tbt_sessions"."status" in ('planned', 'closed')),
	CONSTRAINT "tbt_sessions_language_valid" CHECK ("tbt_sessions"."language" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "tbt_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tbt_topics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid,
	"title" text NOT NULL,
	"language" text NOT NULL,
	"content_version" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tbt_topics_version_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","owner_org_id","title","language","content_version"),
	CONSTRAINT "tbt_topics_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "tbt_topics_language_valid" CHECK ("tbt_topics"."language" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "tbt_topics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "induction_results" ADD CONSTRAINT "induction_results_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "induction_results" ADD CONSTRAINT "induction_results_session_fk" FOREIGN KEY ("tenant_id","project_id","session_id","owner_org_id") REFERENCES "public"."induction_sessions"("tenant_id","project_id","id","owner_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "induction_results" ADD CONSTRAINT "induction_results_corrects_fk" FOREIGN KEY ("tenant_id","session_id","worker_id","corrects_id") REFERENCES "public"."induction_results"("tenant_id","session_id","worker_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "induction_sessions" ADD CONSTRAINT "induction_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "induction_sessions" ADD CONSTRAINT "induction_sessions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_induction_state" ADD CONSTRAINT "person_induction_state_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_attendance" ADD CONSTRAINT "tbt_attendance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_attendance" ADD CONSTRAINT "tbt_attendance_session_fk" FOREIGN KEY ("tenant_id","project_id","session_id","owner_org_id") REFERENCES "public"."tbt_sessions"("tenant_id","project_id","id","owner_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_sessions" ADD CONSTRAINT "tbt_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_sessions" ADD CONSTRAINT "tbt_sessions_topic_fk" FOREIGN KEY ("tenant_id","topic_id") REFERENCES "public"."tbt_topics"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_sessions" ADD CONSTRAINT "tbt_sessions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tbt_topics" ADD CONSTRAINT "tbt_topics_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "induction_results_person_uq" ON "induction_results" USING btree ("tenant_id","session_id","worker_id") WHERE "induction_results"."corrects_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "induction_results_corrected_once_uq" ON "induction_results" USING btree ("tenant_id","corrects_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "induction_results" AS PERMISSIVE FOR ALL TO "pm_app" USING ("induction_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("induction_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "induction_results" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("induction_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "induction_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "induction_results"."tenant_id"
        and "record_party_grant"."project_id" = "induction_results"."project_id"
        and "record_party_grant"."record_type" = 'induction_result'
        and "record_party_grant"."record_id" = "induction_results"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("induction_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "induction_results" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("induction_results"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_results"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "induction_results" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "induction_results" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "induction_results" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "induction_results_holder_insert" ON "induction_results" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("induction_results"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_results_holder_update" ON "induction_results" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("induction_results"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_results_holder_delete" ON "induction_results" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("induction_results"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_results_holder_read" ON "induction_results" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("induction_results"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "induction_sessions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("induction_sessions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_sessions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("induction_sessions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "induction_sessions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_sessions_holder_insert" ON "induction_sessions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("induction_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_sessions_holder_update" ON "induction_sessions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("induction_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "induction_sessions_holder_delete" ON "induction_sessions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("induction_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "person_induction_state" AS PERMISSIVE FOR ALL TO "pm_app" USING ("person_induction_state"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "person_induction_state"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("person_induction_state"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "person_induction_state"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "person_induction_state" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("person_induction_state"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "person_induction_state"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "person_induction_state"."tenant_id"
        and "record_party_grant"."project_id" = "person_induction_state"."project_id"
        and "record_party_grant"."record_type" = 'person_induction_state'
        and "record_party_grant"."record_id" = "person_induction_state"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("person_induction_state"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "person_induction_state"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "person_induction_state" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("person_induction_state"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "person_induction_state"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "person_induction_state" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "person_induction_state" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "person_induction_state" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "person_induction_state_holder_insert" ON "person_induction_state" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("person_induction_state"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "person_induction_state_holder_update" ON "person_induction_state" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("person_induction_state"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "person_induction_state_holder_delete" ON "person_induction_state" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("person_induction_state"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "person_induction_state_holder_read" ON "person_induction_state" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("person_induction_state"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tbt_attendance" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tbt_attendance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_attendance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tbt_attendance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_attendance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "tbt_attendance" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("tbt_attendance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "tbt_attendance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "tbt_attendance"."tenant_id"
        and "record_party_grant"."project_id" = "tbt_attendance"."project_id"
        and "record_party_grant"."record_type" = 'tbt_attendance'
        and "record_party_grant"."record_id" = "tbt_attendance"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("tbt_attendance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_attendance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "tbt_attendance" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("tbt_attendance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_attendance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "tbt_attendance" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "tbt_attendance" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "tbt_attendance" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tbt_attendance_holder_insert" ON "tbt_attendance" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("tbt_attendance"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_attendance_holder_update" ON "tbt_attendance" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("tbt_attendance"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_attendance_holder_delete" ON "tbt_attendance" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("tbt_attendance"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_attendance_holder_read" ON "tbt_attendance" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("tbt_attendance"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "tbt_sessions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tbt_sessions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_sessions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("tbt_sessions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tbt_sessions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_sessions_holder_insert" ON "tbt_sessions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("tbt_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_sessions_holder_update" ON "tbt_sessions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("tbt_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tbt_sessions_holder_delete" ON "tbt_sessions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("tbt_sessions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tbt_topics" AS PERMISSIVE FOR ALL TO "pm_app" USING ("tbt_topics"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tbt_topics"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "tbt_topics" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "tbt_topics" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "tbt_sessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "tbt_sessions" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("attendee_count", "status", "row_version") ON "tbt_sessions" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "induction_sessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "induction_sessions" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("result_count", "status", "row_version") ON "induction_sessions" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "tbt_attendance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('tbt_attendance'::regclass, 'tbt_attendance');
--> statement-breakpoint
GRANT SELECT, INSERT ON "tbt_attendance" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "induction_results" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('induction_results'::regclass, 'induction_result');
--> statement-breakpoint
GRANT SELECT, INSERT ON "induction_results" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "person_induction_state" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('person_induction_state'::regclass, 'person_induction_state');
--> statement-breakpoint
GRANT SELECT, INSERT ON "person_induction_state" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("employer_org_id", "ok", "valid_until", "computed_at", "row_version") ON "person_induction_state" TO "pm_app";
