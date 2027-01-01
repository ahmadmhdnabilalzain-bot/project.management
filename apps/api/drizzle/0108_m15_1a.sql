CREATE TABLE "closeout_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"category" text NOT NULL,
	"title_en" text,
	"title_ar" text,
	"standard_key" text,
	"system_label" text,
	"discipline_code" text,
	"owner_org_id" uuid NOT NULL,
	"named_org_id" uuid,
	"reviewer_org_id" uuid,
	"required" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"not_applicable_reason" text,
	"due_on" date,
	"current_round_no" integer DEFAULT 0 NOT NULL,
	"accepted_round_no" integer,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "closeout_item_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "closeout_item_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "closeout_item_category_valid" CHECK ("closeout_item"."category" in ('om_manual', 'as_built_drawing', 'test_commissioning_certificate', 'warranty_guarantee', 'asset_register', 'training_record', 'spare_parts', 'keys', 'other')),
	CONSTRAINT "closeout_item_discipline_code_valid" CHECK ("closeout_item"."discipline_code" ~ '^[A-Z0-9]{1,10}$'),
	CONSTRAINT "closeout_item_status_valid" CHECK ("closeout_item"."status" in ('draft', 'in_review', 'returned', 'accepted', 'reopened', 'waived', 'not_applicable')),
	CONSTRAINT "closeout_item_title_present" CHECK (coalesce(btrim("closeout_item"."title_en"), btrim("closeout_item"."title_ar"), '') <> ''),
	CONSTRAINT "closeout_item_not_applicable_reason" CHECK (("closeout_item"."status" = 'not_applicable') = ("closeout_item"."not_applicable_reason" is not null)),
	CONSTRAINT "closeout_item_accepted_round" CHECK ("closeout_item"."status" <> 'accepted' or "closeout_item"."accepted_round_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "closeout_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "closeout_item_round" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"round_no" integer NOT NULL,
	"submitted_by" uuid NOT NULL,
	"submitted_org_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"price_free_declared" boolean NOT NULL,
	"note" text,
	"manifest_sha256" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "closeout_item_round_no_uq" UNIQUE("tenant_id","item_id","round_no"),
	CONSTRAINT "closeout_item_round_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "closeout_item_round_price_free" CHECK ("closeout_item_round"."price_free_declared"),
	CONSTRAINT "closeout_item_round_outcome_valid" CHECK ("closeout_item_round"."outcome" in ('pending', 'accepted', 'returned')),
	CONSTRAINT "closeout_item_round_manifest_format" CHECK ("closeout_item_round"."manifest_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "closeout_item_round" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "closeout_item_round_file" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"round_id" uuid NOT NULL,
	"attachment_id" uuid,
	"drawing_revision_id" uuid,
	"name" text NOT NULL,
	CONSTRAINT "closeout_item_round_file_one_source" CHECK (("closeout_item_round_file"."attachment_id" is null) <> ("closeout_item_round_file"."drawing_revision_id" is null))
);
--> statement-breakpoint
ALTER TABLE "closeout_item_round_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "handover_attestation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"attested_by" uuid NOT NULL,
	"attested_org_id" uuid NOT NULL,
	"attested_at" timestamp with time zone NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "handover_attestation_kind_valid" CHECK ("handover_attestation"."kind" in ('authority_outputs', 'package_not_required', 'quality_records')),
	CONSTRAINT "handover_attestation_reason_present" CHECK (btrim("handover_attestation"."reason") <> ''),
	CONSTRAINT "handover_attestation_revoked_whole" CHECK (("handover_attestation"."revoked_at" is null) = ("handover_attestation"."revoked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "handover_attestation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "closeout_item_due_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"from_on" date,
	"to_on" date,
	"changed_by" uuid NOT NULL,
	"changed_org_id" uuid NOT NULL,
	"changed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "closeout_item_due_change" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "handover_settings" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"weight_authority_bps" integer NOT NULL,
	"weight_package_bps" integer NOT NULL,
	"weight_quality_bps" integer NOT NULL,
	"review_sla_days" integer NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handover_settings_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "handover_settings_weights_add_up" CHECK ("handover_settings"."weight_authority_bps" >= 0 and "handover_settings"."weight_package_bps" >= 0 and "handover_settings"."weight_quality_bps" >= 0 and "handover_settings"."weight_authority_bps" + "handover_settings"."weight_package_bps" + "handover_settings"."weight_quality_bps" = 10000),
	CONSTRAINT "handover_settings_sla_range" CHECK ("handover_settings"."review_sla_days" between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "handover_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_named_fk" FOREIGN KEY ("tenant_id","named_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item" ADD CONSTRAINT "closeout_item_reviewer_fk" FOREIGN KEY ("tenant_id","reviewer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD CONSTRAINT "closeout_item_round_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD CONSTRAINT "closeout_item_round_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD CONSTRAINT "closeout_item_round_company_fk" FOREIGN KEY ("tenant_id","submitted_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_round_file" ADD CONSTRAINT "closeout_item_round_file_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_round_file" ADD CONSTRAINT "closeout_item_round_file_round_fk" FOREIGN KEY ("tenant_id","project_id","round_id") REFERENCES "public"."closeout_item_round"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_attestation" ADD CONSTRAINT "handover_attestation_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_attestation" ADD CONSTRAINT "handover_attestation_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_attestation" ADD CONSTRAINT "handover_attestation_company_fk" FOREIGN KEY ("tenant_id","attested_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settings" ADD CONSTRAINT "handover_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settings" ADD CONSTRAINT "handover_settings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_due_change" ADD CONSTRAINT "closeout_item_due_change_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_due_change" ADD CONSTRAINT "closeout_item_due_change_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closeout_item_due_change" ADD CONSTRAINT "closeout_item_due_change_company_fk" FOREIGN KEY ("tenant_id","changed_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "closeout_item_due_change_item_idx" ON "closeout_item_due_change" USING btree ("tenant_id","project_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "closeout_item_standard_uq" ON "closeout_item" USING btree ("tenant_id","project_id","standard_key") WHERE "closeout_item"."standard_key" is not null;--> statement-breakpoint
CREATE INDEX "closeout_item_status_idx" ON "closeout_item" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "closeout_item_owner_idx" ON "closeout_item" USING btree ("tenant_id","project_id","owner_org_id");--> statement-breakpoint
CREATE INDEX "closeout_item_round_item_idx" ON "closeout_item_round" USING btree ("tenant_id","project_id","item_id");--> statement-breakpoint
CREATE INDEX "closeout_item_round_file_round_idx" ON "closeout_item_round_file" USING btree ("tenant_id","project_id","round_id");--> statement-breakpoint
CREATE UNIQUE INDEX "handover_attestation_one_standing_uq" ON "handover_attestation" USING btree ("tenant_id","project_id","kind") WHERE "handover_attestation"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "handover_attestation_project_idx" ON "handover_attestation" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_item" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_item" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_item" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_item_round" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_item_round"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_round"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_item_round"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_round"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_item_round" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_item_round" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_item_round" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_item_round_file" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_item_round_file"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_round_file"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_item_round_file"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_round_file"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_item_round_file" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_item_round_file" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_item_round_file" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "handover_attestation" AS PERMISSIVE FOR ALL TO "pm_app" USING ("handover_attestation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_attestation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("handover_attestation"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_attestation"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "handover_attestation" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "handover_attestation" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "handover_attestation" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "handover_settings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("handover_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("handover_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "handover_settings" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "handover_settings" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "handover_settings" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "closeout_item_due_change" AS PERMISSIVE FOR ALL TO "pm_app" USING ("closeout_item_due_change"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_due_change"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("closeout_item_due_change"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "closeout_item_due_change"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "closeout_item_due_change" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "closeout_item_due_change" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "closeout_item_due_change" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
-- Rollback: drop closeout_item_due_change, closeout_item_round_file, closeout_item_round, closeout_item, handover_attestation and
-- handover_settings, in that order. Nothing else refers to them.
CREATE TRIGGER "closeout_item_bump_row_version" BEFORE UPDATE ON "closeout_item"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "handover_settings_bump_row_version" BEFORE UPDATE ON "handover_settings"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "closeout_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_due_change" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_round" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "closeout_item_round_file" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "handover_attestation" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "handover_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Nothing is deleted. A round is history: only its outcome is written after it is made, its files
-- never, and an attestation is only revoked.
GRANT SELECT, INSERT ON "closeout_item", "closeout_item_round", "closeout_item_round_file", "handover_attestation", "handover_settings" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "closeout_item_due_change" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("title_en", "title_ar", "system_label", "discipline_code", "owner_org_id", "named_org_id", "reviewer_org_id", "required", "status", "not_applicable_reason", "due_on", "current_round_no", "accepted_round_no", "updated_by", "updated_at") ON "closeout_item" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("outcome", "decided_at") ON "closeout_item_round" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("revoked_by", "revoked_at") ON "handover_attestation" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("weight_authority_bps", "weight_package_bps", "weight_quality_bps", "review_sla_days", "updated_by", "updated_at") ON "handover_settings" TO "pm_app";
