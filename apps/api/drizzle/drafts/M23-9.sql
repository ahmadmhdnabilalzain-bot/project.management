-- M23-9: what a specification asks to be submitted, as accepted line by line
-- (docs/design/specified-against-submitted.md section 11). Class WSH.
CREATE TABLE "required_submittals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"section_no" text NOT NULL,
	"spec_section_id" uuid,
	"clause" text NOT NULL,
	"kind" text NOT NULL,
	"title_en" text NOT NULL,
	"title_ar" text,
	"discipline_code" text NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid NOT NULL,
	"source_file_id" uuid NOT NULL,
	"page_no" integer NOT NULL,
	"line_key" text NOT NULL,
	"state" text DEFAULT 'accepted' NOT NULL,
	"accepted_by" uuid NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_by" uuid,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "required_submittals_kind_valid" CHECK ("required_submittals"."kind" in ('mas', 'shop_drawing', 'method_statement', 'rams', 'material_sample', 'drawing')),
	CONSTRAINT "required_submittals_source_valid" CHECK ("required_submittals"."source" in ('drawing', 'submittal')),
	CONSTRAINT "required_submittals_state_valid" CHECK ("required_submittals"."state" in ('accepted', 'withdrawn')),
	CONSTRAINT "required_submittals_line_key_format" CHECK ("required_submittals"."line_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "required_submittals_page_positive" CHECK ("required_submittals"."page_no" > 0),
	CONSTRAINT "required_submittals_withdrawn_says_who" CHECK (("required_submittals"."state" = 'withdrawn') = ("required_submittals"."withdrawn_by" is not null and "required_submittals"."withdrawn_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "required_submittals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_section_fk" FOREIGN KEY ("tenant_id","project_id","spec_section_id") REFERENCES "public"."spec_sections"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_accepted_by_fk" FOREIGN KEY ("tenant_id","accepted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "required_submittals" ADD CONSTRAINT "required_submittals_withdrawn_by_fk" FOREIGN KEY ("tenant_id","withdrawn_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "required_submittals_line_uq" ON "required_submittals" USING btree ("tenant_id","project_id","line_key") WHERE "required_submittals"."state" = 'accepted';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "required_submittals" AS PERMISSIVE FOR ALL TO "pm_app" USING ("required_submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "required_submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("required_submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "required_submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "required_submittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "required_submittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "required_submittals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "consultant_insert" ON "required_submittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null) and "required_submittals"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "consultant_update" ON "required_submittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null) and "required_submittals"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "required_submittals"."state" = 'withdrawn');
--> statement-breakpoint
ALTER TABLE "required_submittals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A line is withdrawn, never deleted, and what was accepted never changes.
GRANT SELECT, INSERT ON "required_submittals" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("state", "withdrawn_by", "withdrawn_at") ON "required_submittals" TO "pm_app";
