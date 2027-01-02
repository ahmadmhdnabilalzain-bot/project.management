-- M13-7a part 1: the private draft register of subcontract variations (CON). Needs M13-1a.
-- Rollback: DROP TABLE "subcontract_variations"; it holds drafts alone.
CREATE TABLE "subcontract_variations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_kind" text DEFAULT 'subcontract' NOT NULL,
	"title_en" text,
	"title_ar" text,
	"description" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"origin" text NOT NULL,
	"cause" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"time_effect_days_claimed" integer,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by_participant_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "subcontract_variations_contract_kind" CHECK ("subcontract_variations"."contract_kind" = 'subcontract'),
	CONSTRAINT "subcontract_variations_title_given" CHECK (coalesce(btrim("subcontract_variations"."title_en"), '') <> '' or coalesce(btrim("subcontract_variations"."title_ar"), '') <> ''),
	CONSTRAINT "subcontract_variations_lang_valid" CHECK ("subcontract_variations"."lang" in ('en', 'ar')),
	CONSTRAINT "subcontract_variations_origin_valid" CHECK ("subcontract_variations"."origin" in ('subcontractor_request', 'contractor_instruction')),
	CONSTRAINT "subcontract_variations_cause_valid" CHECK ("subcontract_variations"."cause" in ('scope_change', 'design_change', 'site_condition', 'change_after_weather_delay', 'change_after_authority_delay', 'change_after_employer_delay', 'statutory_change', 'deviation_ratified', 'other')),
	CONSTRAINT "subcontract_variations_status_valid" CHECK ("subcontract_variations"."status" in ('draft', 'withdrawn')),
	CONSTRAINT "subcontract_variations_days_valid" CHECK ("subcontract_variations"."time_effect_days_claimed" between 0 and 3650),
	CONSTRAINT "subcontract_variations_row_version_positive" CHECK ("subcontract_variations"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_contract_kind_fk" FOREIGN KEY ("tenant_id","contract_id","contract_kind") REFERENCES "public"."contract"("tenant_id","id","kind") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subcontract_variations" ADD CONSTRAINT "subcontract_variations_raised_by_fk" FOREIGN KEY ("tenant_id","project_id","raised_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "subcontract_variations_list_idx" ON "subcontract_variations" USING btree ("tenant_id","contract_id","created_at","id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "subcontract_variations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("subcontract_variations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontract_variations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("subcontract_variations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontract_variations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "subcontract_variations" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "subcontract_variations" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "subcontract_variation_insert" ON "subcontract_variations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("subcontract_variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "subcontract_variations"."status" = 'draft' and "subcontract_variations"."raised_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid and "subcontract_variations"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "subcontract_variation_update" ON "subcontract_variations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("subcontract_variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and "subcontract_variations"."status" = 'draft') WITH CHECK ("subcontract_variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "subcontract_variations"."tenant_id" and c.contract_id = "subcontract_variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
ALTER TABLE "subcontract_variations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "subcontract_variations" FROM "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "subcontract_variations" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("title_en", "title_ar", "description", "lang", "origin", "cause", "status", "time_effect_days_claimed", "updated_at", "row_version") ON "subcontract_variations" TO "pm_app";
