-- M13-1a: the variation register, its money sibling, the cost ledger and the approval policy
-- (design docs/design/variations-and-deviations.md §3.2 and §3.5, RULINGS §14).
-- `variations` holds no money. The three other tables are CON and hold all of it.
CREATE TABLE "contract_approval_policies" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"engineer_authority_minor" bigint,
	"owner_reserved_causes" text[] DEFAULT '{}' NOT NULL,
	"owner_approval_always" boolean DEFAULT true NOT NULL,
	"set_by_participant_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "contract_approval_policies_pk" PRIMARY KEY("tenant_id","contract_id"),
	CONSTRAINT "contract_approval_policies_currency_valid" CHECK ("contract_approval_policies"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "contract_approval_policies_authority_not_negative" CHECK ("contract_approval_policies"."engineer_authority_minor" is null or "contract_approval_policies"."engineer_authority_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "contract_approval_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_approval_policies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "variations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_kind" text DEFAULT 'main' NOT NULL,
	"ref" text,
	"title_en" text,
	"title_ar" text,
	"description" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"origin" text NOT NULL,
	"cause" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"has_cost" boolean DEFAULT false NOT NULL,
	"time_effect_days_claimed" integer,
	"affects_completion" boolean DEFAULT false NOT NULL,
	"awareness_date" date,
	"early_warning_served_on" date,
	"early_warning_served_to" text,
	"owner_approval_required" boolean,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by_participant_id" uuid NOT NULL,
	"shared_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "variations_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "variations_tenant_contract_id_uq" UNIQUE("tenant_id","contract_id","id"),
	CONSTRAINT "variations_contract_kind_main" CHECK ("variations"."contract_kind" = 'main'),
	CONSTRAINT "variations_title_given" CHECK (coalesce(btrim("variations"."title_en"), '') <> '' or coalesce(btrim("variations"."title_ar"), '') <> ''),
	CONSTRAINT "variations_lang_valid" CHECK ("variations"."lang" in ('en', 'ar')),
	CONSTRAINT "variations_origin_valid" CHECK ("variations"."origin" in ('contractor_request', 'engineer_instruction', 'proposal_request', 'owner_request')),
	CONSTRAINT "variations_cause_valid" CHECK ("variations"."cause" in ('scope_change', 'design_change', 'site_condition', 'change_after_weather_delay', 'change_after_authority_delay', 'change_after_employer_delay', 'statutory_change', 'deviation_ratified', 'other')),
	CONSTRAINT "variations_status_valid" CHECK ("variations"."status" in ('draft', 'notified', 'proposal_submitted', 'withdrawn')),
	CONSTRAINT "variations_served_to_valid" CHECK ("variations"."early_warning_served_to" in ('employer', 'engineer', 'both')),
	CONSTRAINT "variations_served_to_named" CHECK ("variations"."early_warning_served_on" is null or "variations"."early_warning_served_to" is not null),
	CONSTRAINT "variations_shared_unless_draft" CHECK ("variations"."status" in ('draft', 'withdrawn') or "variations"."shared_at" is not null),
	CONSTRAINT "variations_row_version_positive" CHECK ("variations"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "variations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "variations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "variation_commercial" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"variation_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"estimated_minor" bigint,
	"quoted_minor" bigint,
	"valuation_basis" text,
	"justification" text DEFAULT '' NOT NULL,
	"updated_by_participant_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "variation_commercial_pk" PRIMARY KEY("tenant_id","variation_id"),
	CONSTRAINT "variation_commercial_currency_valid" CHECK ("variation_commercial"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "variation_commercial_basis_valid" CHECK ("variation_commercial"."valuation_basis" in ('lump_sum', 'measured_rates', 'daywork', 'provisional_sum', 'omission'))
);
--> statement-breakpoint
ALTER TABLE "variation_commercial" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "variation_commercial" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "variation_cost_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"variation_id" uuid NOT NULL,
	"cycle_no" integer NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"entered_by_participant_id" uuid NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variation_cost_entries_kind_valid" CHECK ("variation_cost_entries"."kind" in ('estimate', 'quotation')),
	CONSTRAINT "variation_cost_entries_cycle_positive" CHECK ("variation_cost_entries"."cycle_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "variation_cost_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "variation_cost_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_approval_policies" ADD CONSTRAINT "contract_approval_policies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_approval_policies" ADD CONSTRAINT "contract_approval_policies_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_contract_kind_fk" FOREIGN KEY ("tenant_id","contract_id","contract_kind") REFERENCES "public"."contract"("tenant_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_raised_by_fk" FOREIGN KEY ("tenant_id","project_id","raised_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variation_commercial" ADD CONSTRAINT "variation_commercial_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variation_commercial" ADD CONSTRAINT "variation_commercial_variation_fk" FOREIGN KEY ("tenant_id","contract_id","variation_id") REFERENCES "public"."variations"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variation_cost_entries" ADD CONSTRAINT "variation_cost_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variation_cost_entries" ADD CONSTRAINT "variation_cost_entries_variation_fk" FOREIGN KEY ("tenant_id","contract_id","variation_id") REFERENCES "public"."variations"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "variations_ref_uq" ON "variations" USING btree ("tenant_id","project_id","ref") WHERE "variations"."ref" is not null;--> statement-breakpoint
CREATE INDEX "variations_list_idx" ON "variations" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "variation_cost_entries_variation_idx" ON "variation_cost_entries" USING btree ("tenant_id","variation_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_approval_policies" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_approval_policies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_approval_policies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_approval_policies"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_approval_policies"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "contract_approval_policies" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "contract_approval_policies" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "approval_policy_insert" ON "contract_approval_policies" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "approval_policy_update" ON "contract_approval_policies" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "contract_approval_policies"."tenant_id" and c.contract_id = "contract_approval_policies"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "contract_approval_policies"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "variations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("variations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("variations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "variation_draft_private" ON "variations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "variations"."shared_at" is null then "variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid else true end);--> statement-breakpoint
CREATE POLICY "variation_contractor_insert" ON "variations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "variation_contractor_update" ON "variations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK ("variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "variation_commercial" AS PERMISSIVE FOR ALL TO "pm_app" USING ("variation_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variation_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("variation_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variation_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "variation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "variation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "variation_visible" ON "variation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id")) WITH CHECK (exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id"));--> statement-breakpoint
CREATE POLICY "variation_price_insert" ON "variation_commercial" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified')));--> statement-breakpoint
CREATE POLICY "variation_price_update" ON "variation_commercial" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified'))) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified')));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "variation_cost_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("variation_cost_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variation_cost_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("variation_cost_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "variation_cost_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "variation_cost_entries" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "variation_cost_entries" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "variation_visible" ON "variation_cost_entries" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from variations v where v.tenant_id = "variation_cost_entries"."tenant_id" and v.id = "variation_cost_entries"."variation_id")) WITH CHECK (exists (select 1 from variations v where v.tenant_id = "variation_cost_entries"."tenant_id" and v.id = "variation_cost_entries"."variation_id"));--> statement-breakpoint
CREATE POLICY "variation_price_insert" ON "variation_cost_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_cost_entries"."tenant_id" and v.id = "variation_cost_entries"."variation_id" and v.status in ('draft', 'notified')));--> statement-breakpoint
CREATE POLICY "variation_working_price" ON "variation_commercial" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and case when v.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid then true else v.submitted_at is not null end));--> statement-breakpoint
CREATE POLICY "variation_working_entry" ON "variation_cost_entries" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "variation_cost_entries"."kind" = 'estimate' then true else exists (select 1 from variations v where v.tenant_id = "variation_cost_entries"."tenant_id" and v.id = "variation_cost_entries"."variation_id" and case when v.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid then true else v.submitted_at is not null end) end);--> statement-breakpoint
CREATE POLICY "variation_entry_own_name" ON "variation_cost_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("variation_cost_entries"."entered_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);--> statement-breakpoint
-- What a row may never do, whoever writes it: come back from withdrawn, be hidden again, change its
-- words after it was sent, or claim a price that does not exist (or deny one that does).
CREATE FUNCTION "public"."variations_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status = 'withdrawn' THEN
    RAISE EXCEPTION 'a withdrawn variation is not changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (CASE OLD.status
       WHEN 'draft' THEN NEW.status IN ('notified', 'proposal_submitted', 'withdrawn')
       WHEN 'notified' THEN NEW.status IN ('proposal_submitted', 'withdrawn')
       WHEN 'proposal_submitted' THEN NEW.status = 'withdrawn'
       ELSE false
     END) THEN
    RAISE EXCEPTION 'a variation does not go that way' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status NOT IN ('draft', 'notified') AND
     (NEW.owner_approval_required, NEW.submitted_at, NEW.awareness_date,
      NEW.early_warning_served_on, NEW.early_warning_served_to)
     IS DISTINCT FROM
     (OLD.owner_approval_required, OLD.submitted_at, OLD.awareness_date,
      OLD.early_warning_served_on, OLD.early_warning_served_to) THEN
    RAISE EXCEPTION 'a submitted variation keeps what was fixed' USING ERRCODE = 'check_violation';
  END IF;
  -- The employer reads the working quotation from the moment this date exists.
  IF NEW.submitted_at IS DISTINCT FROM OLD.submitted_at AND NEW.status <> 'proposal_submitted' THEN
    RAISE EXCEPTION 'only a submission dates a variation' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.shared_at IS NOT NULL AND NEW.shared_at IS DISTINCT FROM OLD.shared_at THEN
    RAISE EXCEPTION 'a shared variation stays shared' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.ref IS NOT NULL AND NEW.ref IS DISTINCT FROM OLD.ref THEN
    RAISE EXCEPTION 'a number is never changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status NOT IN ('draft', 'notified') AND
     (NEW.title_en, NEW.title_ar, NEW.description, NEW.lang, NEW.cause,
      NEW.time_effect_days_claimed, NEW.affects_completion)
     IS DISTINCT FROM
     (OLD.title_en, OLD.title_ar, OLD.description, OLD.lang, OLD.cause,
      OLD.time_effect_days_claimed, OLD.affects_completion) THEN
    RAISE EXCEPTION 'a submitted variation keeps its words' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.has_cost AND NOT NEW.has_cost THEN
    RAISE EXCEPTION 'a price is not unsaid' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.has_cost AND NOT OLD.has_cost AND NOT EXISTS (
    SELECT 1 FROM public.variation_commercial c
     WHERE c.tenant_id = NEW.tenant_id AND c.variation_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'has_cost follows the price row' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."variations_keep_history"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "variations_keep_history" BEFORE UPDATE ON "variations"
  FOR EACH ROW EXECUTE FUNCTION "public"."variations_keep_history"();--> statement-breakpoint
-- A new row is a draft without a price: the price row needs the variation first.
CREATE FUNCTION "public"."variations_start_as_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'draft' OR NEW.has_cost OR NEW.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'a variation starts as a draft without a price' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."variations_start_as_draft"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "variations_start_as_draft" BEFORE INSERT ON "variations"
  FOR EACH ROW EXECUTE FUNCTION "public"."variations_start_as_draft"();--> statement-breakpoint
-- The ledger is history for everyone, whatever is granted.
CREATE FUNCTION "public"."variation_cost_entries_keep"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'a ledger line is never changed or removed' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."variation_cost_entries_keep"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "variation_cost_entries_keep" BEFORE UPDATE OR DELETE ON "variation_cost_entries"
  FOR EACH ROW EXECUTE FUNCTION "public"."variation_cost_entries_keep"();--> statement-breakpoint
-- Runs as the writer, so the register's own policies apply to the update. It counts no version: a
-- price says nothing new to a reader of the register.
CREATE FUNCTION "public"."variations_mark_priced"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.variations SET has_cost = true
   WHERE tenant_id = NEW.tenant_id AND id = NEW.variation_id AND NOT has_cost;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."variations_mark_priced"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "variation_commercial_marks_priced" AFTER INSERT ON "variation_commercial"
  FOR EACH ROW EXECUTE FUNCTION "public"."variations_mark_priced"();--> statement-breakpoint
GRANT SELECT, INSERT ON "variations", "variation_commercial", "variation_cost_entries", "contract_approval_policies" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("ref", "title_en", "title_ar", "description", "lang", "cause", "status", "has_cost", "time_effect_days_claimed", "affects_completion", "awareness_date", "early_warning_served_on", "early_warning_served_to", "owner_approval_required", "shared_at", "submitted_at", "updated_at", "row_version") ON "variations" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "estimated_minor", "quoted_minor", "valuation_basis", "justification", "updated_by_participant_id", "updated_at", "row_version") ON "variation_commercial" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "engineer_authority_minor", "owner_reserved_causes", "owner_approval_always", "set_by_participant_id", "updated_at", "row_version") ON "contract_approval_policies" TO "pm_app";
