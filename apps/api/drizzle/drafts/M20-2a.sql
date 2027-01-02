-- M20-2a: the runs and hints of the AI hints, each seen by its owning company alone, and the
-- hourly count of runs per person.
CREATE TABLE "ai_hint_clause_refs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hint_id" uuid NOT NULL,
	"clause_id" text NOT NULL,
	"code_id" text NOT NULL,
	"edition" text NOT NULL,
	"clause_number" text NOT NULL,
	"corpus_version" text NOT NULL,
	CONSTRAINT "ai_hint_clause_refs_once_uq" UNIQUE("tenant_id","hint_id","clause_id")
);
--> statement-breakpoint
ALTER TABLE "ai_hint_clause_refs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "ai_hint_rate_windows" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"runs" integer NOT NULL,
	CONSTRAINT "ai_hint_rate_windows_pk" PRIMARY KEY("tenant_id","user_id","window_start")
);
--> statement-breakpoint
ALTER TABLE "ai_hint_rate_windows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "ai_hint_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"unavailable_reason" text,
	"check_ids" text[] NOT NULL,
	"catalogue_hash" text NOT NULL,
	"corpus_version" text NOT NULL,
	"model_id" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"hint_count" integer DEFAULT 0 NOT NULL,
	"dropped_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "ai_hint_runs_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "ai_hint_runs_mode_valid" CHECK ("ai_hint_runs"."mode" in ('pre_submission', 'review')),
	CONSTRAINT "ai_hint_runs_status_valid" CHECK ("ai_hint_runs"."status" in ('queued', 'running', 'completed', 'unavailable')),
	CONSTRAINT "ai_hint_runs_reason_valid" CHECK ("ai_hint_runs"."unavailable_reason" in ('disabled', 'budget', 'provider_error', 'invalid_output', 'policy'))
);
--> statement-breakpoint
ALTER TABLE "ai_hint_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "ai_hints" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"check_id" text NOT NULL,
	"category" text NOT NULL,
	"message" text NOT NULL,
	"sheet_ref" text,
	"confidence" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_hints_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "ai_hints_audience_valid" CHECK ("ai_hints"."audience" in ('uploader', 'reviewer')),
	CONSTRAINT "ai_hints_category_valid" CHECK ("ai_hints"."category" in ('dimension', 'scale', 'title_block', 'revision', 'cross_sheet_reference', 'schedule_mismatch', 'boq_arithmetic', 'specification_mismatch', 'code_requirement', 'other')),
	CONSTRAINT "ai_hints_confidence_valid" CHECK ("ai_hints"."confidence" in ('low', 'medium', 'high')),
	CONSTRAINT "ai_hints_message_length" CHECK (char_length("ai_hints"."message") between 1 and 280)
);
--> statement-breakpoint
ALTER TABLE "ai_hints" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_hint_clause_refs" ADD CONSTRAINT "ai_hint_clause_refs_hint_fk" FOREIGN KEY ("tenant_id","project_id","hint_id") REFERENCES "public"."ai_hints"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_hint_rate_windows" ADD CONSTRAINT "ai_hint_rate_windows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_hint_runs" ADD CONSTRAINT "ai_hint_runs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ai_hints" ADD CONSTRAINT "ai_hints_run_fk" FOREIGN KEY ("tenant_id","project_id","run_id") REFERENCES "public"."ai_hint_runs"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "ai_hint_runs_one_active_uq" ON "ai_hint_runs" USING btree ("tenant_id","project_id","attachment_id","mode","owner_org_id") WHERE "ai_hint_runs"."status" in ('queued', 'running');
--> statement-breakpoint
CREATE INDEX "ai_hint_runs_requester_idx" ON "ai_hint_runs" USING btree ("tenant_id","requested_by","created_at");
--> statement-breakpoint
CREATE INDEX "ai_hints_revision_idx" ON "ai_hints" USING btree ("tenant_id","project_id","submittal_revision_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ai_hint_clause_refs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ai_hint_clause_refs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_clause_refs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ai_hint_clause_refs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_clause_refs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "ai_hint_clause_refs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ai_hint_clause_refs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hint_clause_refs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hint_clause_refs"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hint_clause_refs"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint'
        and "record_party_grant"."record_id" = "ai_hint_clause_refs"."hint_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("ai_hint_clause_refs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hint_clause_refs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hint_clause_refs"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hint_clause_refs"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint'
        and "record_party_grant"."record_id" = "ai_hint_clause_refs"."hint_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "ai_hint_clause_refs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "ai_hint_clause_refs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "ai_hint_clause_refs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_hint_rate_windows" AS PERMISSIVE FOR ALL TO public USING ("ai_hint_rate_windows"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_hint_rate_windows"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ai_hint_runs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ai_hint_runs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_runs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ai_hint_runs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_runs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "ai_hint_runs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ai_hint_runs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hint_runs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hint_runs"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hint_runs"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint_run'
        and "record_party_grant"."record_id" = "ai_hint_runs"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("ai_hint_runs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_runs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "ai_hint_runs" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("ai_hint_runs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_runs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "ai_hint_runs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "ai_hint_runs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "ai_hint_runs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ai_hints" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ai_hints"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hints"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ai_hints"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hints"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "ai_hints" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ai_hints"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hints"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hints"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hints"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint'
        and "record_party_grant"."record_id" = "ai_hints"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("ai_hints"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hints"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "ai_hints" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("ai_hints"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hints"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "ai_hints" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "ai_hints" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "ai_hints" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "ai_hint_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('ai_hint_runs'::regclass, 'ai_hint_run');
--> statement-breakpoint
ALTER TABLE "ai_hints" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('ai_hints'::regclass, 'ai_hint');
--> statement-breakpoint
ALTER TABLE "ai_hint_clause_refs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('ai_hint_clause_refs'::regclass, 'ai_hint', 'hint_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_hint_runs", "ai_hints", "ai_hint_clause_refs" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "unavailable_reason", "input_tokens", "output_tokens", "hint_count", "dropped_count", "finished_at") ON "ai_hint_runs" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "ai_hint_rate_windows" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_hint_rate_windows" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("runs") ON "ai_hint_rate_windows" TO "pm_app";
