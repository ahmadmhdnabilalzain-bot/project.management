CREATE TABLE "bond" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"issuer_name" text NOT NULL,
	"issued_on" date NOT NULL,
	"required_until" date,
	"status" text DEFAULT 'active' NOT NULL,
	"end_reason" text,
	"expires_on" date NOT NULL,
	"recorded_by_participant_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bond_scope_uq" UNIQUE("tenant_id","project_id","contract_id","id"),
	CONSTRAINT "bond_kind_valid" CHECK ("bond"."kind" in ('bid', 'performance', 'advance_payment', 'retention', 'other')),
	CONSTRAINT "bond_status_valid" CHECK ("bond"."status" in ('active', 'released', 'called', 'cancelled')),
	CONSTRAINT "bond_ended_has_reason" CHECK (("bond"."status" <> 'active') = ("bond"."end_reason" is not null)),
	CONSTRAINT "bond_dates_in_order" CHECK ("bond"."expires_on" >= "bond"."issued_on"),
	CONSTRAINT "bond_issuer_length" CHECK (length("bond"."issuer_name") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "bond" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bond_value" (
	"bond_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"set_by_participant_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"value_minor" bigint NOT NULL,
	"bond_number" text NOT NULL,
	CONSTRAINT "bond_value_currency_valid" CHECK ("bond_value"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "bond_value_not_negative" CHECK ("bond_value"."value_minor" >= 0),
	CONSTRAINT "bond_value_number_length" CHECK (length("bond_value"."bond_number") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "bond_value" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "expiry_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"bond_id" uuid,
	"policy_id" uuid,
	"warning" text NOT NULL,
	"expires_on" date NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expiry_notice_once_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","bond_id","policy_id","warning","expires_on"),
	CONSTRAINT "expiry_notice_one_subject" CHECK (num_nonnulls("expiry_notice"."bond_id", "expiry_notice"."policy_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "expiry_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "insurance_policy" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"class" text NOT NULL,
	"insurer_name" text NOT NULL,
	"insured_parties" text NOT NULL,
	"starts_on" date NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"end_reason" text,
	"expires_on" date NOT NULL,
	"recorded_by_participant_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurance_policy_scope_uq" UNIQUE("tenant_id","project_id","contract_id","id"),
	CONSTRAINT "insurance_policy_class_valid" CHECK ("insurance_policy"."class" in ('contractors_all_risks', 'third_party_liability', 'workmens_compensation', 'professional_indemnity', 'plant_and_equipment', 'other')),
	CONSTRAINT "insurance_policy_status_valid" CHECK ("insurance_policy"."status" in ('active', 'released', 'called', 'cancelled')),
	CONSTRAINT "insurance_policy_ended_has_reason" CHECK (("insurance_policy"."status" <> 'active') = ("insurance_policy"."end_reason" is not null)),
	CONSTRAINT "insurance_policy_dates_in_order" CHECK ("insurance_policy"."expires_on" >= "insurance_policy"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "insurance_policy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "insurance_value" (
	"policy_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"set_by_participant_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"policy_number" text NOT NULL,
	"limit_minor" bigint NOT NULL,
	"deductible_minor" bigint NOT NULL,
	"premium_minor" bigint NOT NULL,
	CONSTRAINT "insurance_value_currency_valid" CHECK ("insurance_value"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "insurance_value_not_negative" CHECK ("insurance_value"."limit_minor" >= 0 and "insurance_value"."deductible_minor" >= 0 and "insurance_value"."premium_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "insurance_value" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_extension" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"bond_id" uuid,
	"policy_id" uuid,
	"previous_expires_on" date NOT NULL,
	"expires_on" date NOT NULL,
	"reason" text NOT NULL,
	"recorded_by_participant_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_extension_later" CHECK ("security_extension"."expires_on" > "security_extension"."previous_expires_on"),
	CONSTRAINT "security_extension_one_subject" CHECK (num_nonnulls("security_extension"."bond_id", "security_extension"."policy_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "security_extension" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bond" ADD CONSTRAINT "bond_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond" ADD CONSTRAINT "bond_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond" ADD CONSTRAINT "bond_recorded_by_fk" FOREIGN KEY ("tenant_id","project_id","recorded_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond_value" ADD CONSTRAINT "bond_value_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bond_value" ADD CONSTRAINT "bond_value_bond_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","bond_id") REFERENCES "public"."bond"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_notice" ADD CONSTRAINT "expiry_notice_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_notice" ADD CONSTRAINT "expiry_notice_bond_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","bond_id") REFERENCES "public"."bond"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_notice" ADD CONSTRAINT "expiry_notice_policy_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","policy_id") REFERENCES "public"."insurance_policy"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policy" ADD CONSTRAINT "insurance_policy_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policy" ADD CONSTRAINT "insurance_policy_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_policy" ADD CONSTRAINT "insurance_policy_recorded_by_fk" FOREIGN KEY ("tenant_id","project_id","recorded_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_value" ADD CONSTRAINT "insurance_value_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_value" ADD CONSTRAINT "insurance_value_policy_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","policy_id") REFERENCES "public"."insurance_policy"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_extension" ADD CONSTRAINT "security_extension_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_extension" ADD CONSTRAINT "security_extension_bond_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","bond_id") REFERENCES "public"."bond"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_extension" ADD CONSTRAINT "security_extension_policy_fk" FOREIGN KEY ("tenant_id","project_id","contract_id","policy_id") REFERENCES "public"."insurance_policy"("tenant_id","project_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bond_contract_idx" ON "bond" USING btree ("tenant_id","project_id","contract_id");--> statement-breakpoint
CREATE INDEX "insurance_policy_contract_idx" ON "insurance_policy" USING btree ("tenant_id","project_id","contract_id");--> statement-breakpoint
CREATE POLICY "bond_due_for_tick" ON "bond" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("bond"."status" = 'active');--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bond" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bond"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bond"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bond"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bond"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "bond" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "bond"."tenant_id" and c.contract_id = "bond"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "bond"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond"."tenant_id" and c.contract_id = "bond"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "bond"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "bond" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond"."tenant_id" and c.contract_id = "bond"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_update" ON "bond" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "bond"."tenant_id" and c.contract_id = "bond"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond"."tenant_id" and c.contract_id = "bond"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bond_value" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bond_value"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bond_value"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bond_value"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bond_value"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "bond_value" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "bond_value" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "bond_value" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_update" ON "bond_value" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "bond_value"."tenant_id" and c.contract_id = "bond_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "bond_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "expiry_notice_for_tick" ON "expiry_notice" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "expiry_notice" AS PERMISSIVE FOR ALL TO "pm_app" USING ("expiry_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "expiry_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("expiry_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "expiry_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "expiry_notice" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "expiry_notice"."tenant_id" and c.contract_id = "expiry_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "expiry_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "expiry_notice"."tenant_id" and c.contract_id = "expiry_notice"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "expiry_notice"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "insurance_policy_due_for_tick" ON "insurance_policy" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("insurance_policy"."status" = 'active');--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "insurance_policy" AS PERMISSIVE FOR ALL TO "pm_app" USING ("insurance_policy"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "insurance_policy"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("insurance_policy"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "insurance_policy"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "insurance_policy" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "insurance_policy"."tenant_id" and c.contract_id = "insurance_policy"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "insurance_policy"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_policy"."tenant_id" and c.contract_id = "insurance_policy"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "insurance_policy"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "insurance_policy" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_policy"."tenant_id" and c.contract_id = "insurance_policy"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_policy"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_update" ON "insurance_policy" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "insurance_policy"."tenant_id" and c.contract_id = "insurance_policy"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_policy"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_policy"."tenant_id" and c.contract_id = "insurance_policy"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_policy"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "insurance_value" AS PERMISSIVE FOR ALL TO "pm_app" USING ("insurance_value"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "insurance_value"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("insurance_value"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "insurance_value"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "insurance_value" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "insurance_value" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "insurance_value" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_update" ON "insurance_value" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "insurance_value"."tenant_id" and c.contract_id = "insurance_value"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "insurance_value"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "security_extension" AS PERMISSIVE FOR ALL TO "pm_app" USING ("security_extension"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "security_extension"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("security_extension"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "security_extension"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "security_extension" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "security_extension"."tenant_id" and c.contract_id = "security_extension"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "security_extension"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "security_extension"."tenant_id" and c.contract_id = "security_extension"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "security_extension"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_party_insert" ON "security_extension" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "security_extension"."tenant_id" and c.contract_id = "security_extension"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "security_extension"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE TRIGGER "bond_bump_row_version" BEFORE UPDATE ON "bond"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "insurance_policy_bump_row_version" BEFORE UPDATE ON "insurance_policy"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "bond_value_bump_row_version" BEFORE UPDATE ON "bond_value"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "insurance_value_bump_row_version" BEFORE UPDATE ON "insurance_value"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "bond" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bond_value" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insurance_policy" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insurance_value" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_extension" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expiry_notice" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "bond", "bond_value", "insurance_policy", "insurance_value", "security_extension", "expiry_notice" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "end_reason", "expires_on", "row_version", "updated_at") ON "bond", "insurance_policy" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "value_minor", "bond_number", "row_version", "set_by_participant_id", "updated_at") ON "bond_value" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "policy_number", "limit_minor", "deductible_minor", "premium_minor", "row_version", "set_by_participant_id", "updated_at") ON "insurance_value" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "contract_id", "expires_on", "status") ON "bond", "insurance_policy" TO "pm_timer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "bond_id", "policy_id", "warning", "expires_on") ON "expiry_notice" TO "pm_timer";
