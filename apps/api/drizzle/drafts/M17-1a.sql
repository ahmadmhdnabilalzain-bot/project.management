-- M17-1a: the client decisions log (design client-decisions-and-owner-brief §2). Generated from
-- decisions/decision.schema.ts, then the grants and triggers. Restore: drop the six tables, the constraint grt_attachments_parent_uq and the
-- function client_decision_updates_append_only.
CREATE TABLE "client_decision_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"role" text NOT NULL,
	"option_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "client_decision_files_once_uq" UNIQUE("tenant_id","decision_id","attachment_id"),
	CONSTRAINT "client_decision_files_role_valid" CHECK ("client_decision_files"."role" in ('option_image', 'option_datasheet', 'decision_support', 'decision_record'))
);
--> statement-breakpoint
ALTER TABLE "client_decision_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_decision_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"linked_kind" text NOT NULL,
	"linked_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "client_decision_links_once_uq" UNIQUE("tenant_id","decision_id","linked_kind","linked_id"),
	CONSTRAINT "client_decision_links_kind_valid" CHECK ("client_decision_links"."linked_kind" in ('rfi', 'submittal', 'meeting_item', 'drawing_revision', 'variation', 'deviation')),
	CONSTRAINT "client_decision_links_relation_valid" CHECK ("client_decision_links"."relation" in ('raised_from', 'related', 'answers', 'resulted_in'))
);
--> statement-breakpoint
ALTER TABLE "client_decision_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_decision_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"option_no" integer NOT NULL,
	"label_en" text,
	"label_ar" text,
	"description" text,
	"lang" text NOT NULL,
	"recommended" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "client_decision_options_decision_id_uq" UNIQUE("tenant_id","decision_id","id"),
	CONSTRAINT "client_decision_options_no_uq" UNIQUE("tenant_id","decision_id","option_no"),
	CONSTRAINT "client_decision_options_no_valid" CHECK ("client_decision_options"."option_no" between 1 and 10),
	CONSTRAINT "client_decision_options_label_present" CHECK (coalesce(btrim("client_decision_options"."label_en"), '') <> '' or coalesce(btrim("client_decision_options"."label_ar"), '') <> ''),
	CONSTRAINT "client_decision_options_lang_valid" CHECK ("client_decision_options"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "client_decision_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_decision_settings" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"default_lead_time_working_days" integer DEFAULT 10 NOT NULL,
	"min_response_working_days" integer DEFAULT 2 NOT NULL,
	"signature_required" boolean DEFAULT false NOT NULL,
	"reminder_offsets_working_days" integer[] DEFAULT '{5,2,0}' NOT NULL,
	CONSTRAINT "client_decision_settings_pk" PRIMARY KEY("tenant_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "client_decision_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_decision_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"due_on_before" date,
	"due_on_after" date,
	"reason_code" text,
	"org_id" uuid,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_decision_updates_kind_valid" CHECK ("client_decision_updates"."kind" in ('created', 'submitted', 'resubmitted', 'redated', 'baseline_revised', 'clarification_requested', 'replied', 'returned', 'decided', 'withdrawn', 'superseded', 'overdue', 'blocker_raised', 'unassignable'))
);
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "client_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"raised_by_participant_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"ref" text,
	"title_en" text,
	"title_ar" text,
	"category" text NOT NULL,
	"response_kind" text NOT NULL,
	"description" text,
	"lang" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_ref_id" uuid,
	"affected_org_id" uuid NOT NULL,
	"addressed_org_id" uuid NOT NULL,
	"addressed_role" text,
	"wbs_node_id" uuid,
	"location_node_id" uuid,
	"discipline_code" text,
	"lead_time_working_days" integer,
	"due_on" date NOT NULL,
	"due_basis" text NOT NULL,
	"due_reason_code" text,
	"baseline_id" uuid,
	"activity_planned_start" date,
	"effect_areas" text[] NOT NULL,
	"critical_to_handover" boolean DEFAULT false NOT NULL,
	"slip_days_per_day_late" numeric(3, 1) DEFAULT 0 NOT NULL,
	"has_cost_if_late" boolean DEFAULT false NOT NULL,
	"late_effect_text" text,
	"late_effect_lang" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"selected_option_id" uuid,
	"decision_note" text,
	"decision_note_lang" text,
	"decided_at" timestamp with time zone,
	"decided_by_participant_id" uuid,
	"decided_for_org_id" uuid,
	"decided_late_working_days" integer,
	"overdue_since" timestamp with time zone,
	"blocker_id" uuid,
	"supersedes_decision_id" uuid,
	"superseded_by_decision_id" uuid,
	"workflow_instance_id" uuid,
	"workflow_cycle" integer,
	CONSTRAINT "client_decisions_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "client_decisions_row_version_positive" CHECK ("client_decisions"."row_version" >= 1),
	CONSTRAINT "client_decisions_title_present" CHECK (coalesce(btrim("client_decisions"."title_en"), '') <> '' or coalesce(btrim("client_decisions"."title_ar"), '') <> ''),
	CONSTRAINT "client_decisions_category_valid" CHECK ("client_decisions"."category" in ('finish_selection', 'design_choice', 'scope_choice', 'information_needed', 'other')),
	CONSTRAINT "client_decisions_response_valid" CHECK ("client_decisions"."response_kind" in ('choice', 'answer')),
	CONSTRAINT "client_decisions_source_valid" CHECK ("client_decisions"."source_kind" in ('rfi', 'submittal', 'meeting_item', 'manual')),
	CONSTRAINT "client_decisions_source_named" CHECK ("client_decisions"."source_kind" = 'manual' or "client_decisions"."source_ref_id" is not null),
	CONSTRAINT "client_decisions_lang_valid" CHECK ("client_decisions"."lang" in ('en', 'ar')),
	CONSTRAINT "client_decisions_other_company" CHECK ("client_decisions"."addressed_org_id" <> "client_decisions"."affected_org_id"),
	CONSTRAINT "client_decisions_lead_time_valid" CHECK ("client_decisions"."lead_time_working_days" between 0 and 365),
	CONSTRAINT "client_decisions_due_basis_valid" CHECK ("client_decisions"."due_basis" in ('programme_derived', 'manual')),
	CONSTRAINT "client_decisions_due_reason_valid" CHECK ("client_decisions"."due_reason_code" in ('no_programme_link', 'agreed_in_meeting', 'authority_deadline', 'contract_deadline', 'other')),
	CONSTRAINT "client_decisions_manual_date_explained" CHECK ("client_decisions"."due_basis" <> 'manual' or "client_decisions"."due_reason_code" is not null),
	CONSTRAINT "client_decisions_effects_valid" CHECK ("client_decisions"."effect_areas" <@ array['programme', 'cost', 'quality', 'safety', 'authority']::text[]),
	CONSTRAINT "client_decisions_slip_valid" CHECK ("client_decisions"."slip_days_per_day_late" between 0 and 5
        and ("client_decisions"."critical_to_handover" or "client_decisions"."slip_days_per_day_late" = 0)),
	CONSTRAINT "client_decisions_status_valid" CHECK ("client_decisions"."status" in ('draft', 'open', 'returned', 'decided', 'withdrawn')),
	CONSTRAINT "client_decisions_decided_complete" CHECK ("client_decisions"."status" <> 'decided'
        or ("client_decisions"."response_kind" = 'choice' and "client_decisions"."selected_option_id" is not null)
        or ("client_decisions"."response_kind" = 'answer' and "client_decisions"."decision_note" is not null))
);
--> statement-breakpoint
ALTER TABLE "client_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_decision_files" ADD CONSTRAINT "client_decision_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_files" ADD CONSTRAINT "client_decision_files_decision_fk" FOREIGN KEY ("tenant_id","project_id","decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD CONSTRAINT "grt_attachments_parent_uq" UNIQUE("tenant_id","record_id","id");--> statement-breakpoint
ALTER TABLE "client_decision_files" ADD CONSTRAINT "client_decision_files_attachment_fk" FOREIGN KEY ("tenant_id","decision_id","attachment_id") REFERENCES "public"."grt_attachments"("tenant_id","record_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_files" ADD CONSTRAINT "client_decision_files_option_fk" FOREIGN KEY ("tenant_id","decision_id","option_id") REFERENCES "public"."client_decision_options"("tenant_id","decision_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_files" ADD CONSTRAINT "client_decision_files_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_links" ADD CONSTRAINT "client_decision_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_links" ADD CONSTRAINT "client_decision_links_decision_fk" FOREIGN KEY ("tenant_id","project_id","decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_links" ADD CONSTRAINT "client_decision_links_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_options" ADD CONSTRAINT "client_decision_options_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_options" ADD CONSTRAINT "client_decision_options_decision_fk" FOREIGN KEY ("tenant_id","project_id","decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_options" ADD CONSTRAINT "client_decision_options_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_settings" ADD CONSTRAINT "client_decision_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_settings" ADD CONSTRAINT "client_decision_settings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD CONSTRAINT "client_decision_updates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD CONSTRAINT "client_decision_updates_decision_fk" FOREIGN KEY ("tenant_id","project_id","decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_affected_org_fk" FOREIGN KEY ("tenant_id","affected_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_addressed_org_fk" FOREIGN KEY ("tenant_id","addressed_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_supersedes_fk" FOREIGN KEY ("tenant_id","project_id","supersedes_decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_superseded_by_fk" FOREIGN KEY ("tenant_id","project_id","superseded_by_decision_id") REFERENCES "public"."client_decisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_decisions" ADD CONSTRAINT "client_decisions_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_decision_options_recommended_uq" ON "client_decision_options" USING btree ("tenant_id","decision_id") WHERE "client_decision_options"."recommended";--> statement-breakpoint
CREATE INDEX "client_decision_updates_decision_idx" ON "client_decision_updates" USING btree ("tenant_id","decision_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "client_decisions_ref_uq" ON "client_decisions" USING btree ("tenant_id","project_id","ref") WHERE "client_decisions"."ref" is not null;--> statement-breakpoint
CREATE INDEX "client_decisions_log_idx" ON "client_decisions" USING btree ("tenant_id","project_id","due_on","id");--> statement-breakpoint
CREATE INDEX "client_decisions_status_idx" ON "client_decisions" USING btree ("tenant_id","project_id","status","due_on");--> statement-breakpoint
CREATE INDEX "client_decisions_addressed_idx" ON "client_decisions" USING btree ("tenant_id","project_id","addressed_org_id","status");--> statement-breakpoint
CREATE INDEX "client_decisions_affected_idx" ON "client_decisions" USING btree ("tenant_id","project_id","affected_org_id","status");--> statement-breakpoint
CREATE INDEX "client_decisions_overdue_idx" ON "client_decisions" USING btree ("tenant_id","project_id","overdue_since") WHERE "client_decisions"."overdue_since" is not null;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_files" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decision_files" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decision_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_files"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_files"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_files"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decision_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_files"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_files"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_files"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decision_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decision_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decision_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decision_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_files"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_files"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_files"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decision_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_files"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_files"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_files"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decision_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_files"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_files"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_files"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_links" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decision_links" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decision_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_links"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_links"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_links"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decision_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_links"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_links"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_links"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decision_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decision_links" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decision_links" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decision_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_links"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_links"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_links"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decision_links" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_links"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_links"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_links"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decision_links" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_links"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_links"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_links"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_options" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_options"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_options"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_options"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_options"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decision_options" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decision_options"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_options"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_options"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_options"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_options"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decision_options"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_options"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_options"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_options"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_options"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decision_options" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decision_options" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decision_options" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decision_options" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_options"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_options"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_options"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decision_options" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_options"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_options"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_options"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decision_options" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_options"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_options"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_options"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_settings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decision_updates" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decision_updates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_updates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decision_updates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decision_updates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decision_updates" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decision_updates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_updates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_updates"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_updates"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_updates"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decision_updates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decision_updates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decision_updates"."tenant_id"
        and "record_party_grant"."project_id" = "client_decision_updates"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decision_updates"."decision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decision_updates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decision_updates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decision_updates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decision_updates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_updates"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_updates"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_updates"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decision_updates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_updates"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_updates"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_updates"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decision_updates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decision_updates"."tenant_id"
      and "record_party_grant"."project_id" = "client_decision_updates"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decision_updates"."decision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "client_decisions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("client_decisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("client_decisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "client_decisions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("client_decisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "client_decisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "client_decisions"."tenant_id"
        and "record_party_grant"."project_id" = "client_decisions"."project_id"
        and "record_party_grant"."record_type" = 'client_decision'
        and "record_party_grant"."record_id" = "client_decisions"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("client_decisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "client_decisions" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("client_decisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "client_decisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "client_decisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "client_decisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "client_decisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "client_decisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decisions"."tenant_id"
      and "record_party_grant"."project_id" = "client_decisions"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decisions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "client_decisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decisions"."tenant_id"
      and "record_party_grant"."project_id" = "client_decisions"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decisions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "client_decisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "client_decisions"."tenant_id"
      and "record_party_grant"."project_id" = "client_decisions"."project_id"
      and "record_party_grant"."record_type" = 'client_decision'
      and "record_party_grant"."record_id" = "client_decisions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
ALTER TABLE "client_decisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('client_decisions'::regclass, 'client_decision');
--> statement-breakpoint
ALTER TABLE "client_decision_options" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('client_decision_options'::regclass, 'client_decision', 'decision_id');
--> statement-breakpoint
ALTER TABLE "client_decision_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('client_decision_links'::regclass, 'client_decision', 'decision_id');
--> statement-breakpoint
ALTER TABLE "client_decision_updates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('client_decision_updates'::regclass, 'client_decision', 'decision_id');
--> statement-breakpoint
ALTER TABLE "client_decision_files" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('client_decision_files'::regclass, 'client_decision', 'decision_id');
--> statement-breakpoint
ALTER TABLE "client_decision_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "client_decisions_bump_row_version" BEFORE UPDATE ON "client_decisions"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE FUNCTION "client_decision_updates_append_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'the history of a decision is append only' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "client_decision_updates_append_only"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "client_decision_updates_no_change" BEFORE UPDATE OR DELETE ON "client_decision_updates"
FOR EACH ROW EXECUTE FUNCTION "client_decision_updates_append_only"();
--> statement-breakpoint
CREATE TRIGGER "client_decision_updates_no_truncate" BEFORE TRUNCATE ON "client_decision_updates"
FOR EACH STATEMENT EXECUTE FUNCTION "client_decision_updates_append_only"();
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ENABLE ALWAYS TRIGGER "client_decision_updates_no_change";
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ENABLE ALWAYS TRIGGER "client_decision_updates_no_truncate";
--> statement-breakpoint
GRANT SELECT, INSERT ON "client_decisions" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("ref", "title_en", "title_ar", "category", "response_kind", "description", "lang", "source_kind",
	"source_ref_id", "affected_org_id", "addressed_org_id", "addressed_role", "wbs_node_id", "location_node_id",
	"discipline_code", "lead_time_working_days", "due_on", "due_basis", "due_reason_code", "baseline_id",
	"activity_planned_start", "effect_areas", "critical_to_handover", "slip_days_per_day_late", "has_cost_if_late",
	"late_effect_text", "late_effect_lang", "status", "selected_option_id", "decision_note", "decision_note_lang",
	"decided_at", "decided_by_participant_id", "decided_for_org_id", "decided_late_working_days",
	"supersedes_decision_id", "superseded_by_decision_id", "workflow_instance_id", "workflow_cycle", "overdue_since",
	"row_version", "updated_by", "updated_at") ON "client_decisions" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_decision_options", "client_decision_links", "client_decision_files" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "client_decision_updates" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "client_decision_settings" TO "pm_app";
