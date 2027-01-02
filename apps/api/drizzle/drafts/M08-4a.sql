CREATE TABLE "incident_costs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"bearing_org_id" uuid NOT NULL,
	"cost_kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"incurred_on" date NOT NULL,
	"note" text NOT NULL,
	"language" text NOT NULL,
	"claim_status" text NOT NULL,
	"claim_reference" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"withdrawn_by" uuid,
	"withdrawn_at" timestamp with time zone,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incident_costs_kind_valid" CHECK ("incident_costs"."cost_kind" in ('medical_treatment_cost', 'property_damage_repair', 'third_party_claim', 'delay_and_standby', 'authority_fine', 'insurance_recovery')),
	CONSTRAINT "incident_costs_claim_valid" CHECK ("incident_costs"."claim_status" in ('none', 'notified', 'submitted', 'settled', 'rejected')),
	CONSTRAINT "incident_costs_lang_valid" CHECK ("incident_costs"."language" in ('en', 'ar')),
	CONSTRAINT "incident_costs_amount_valid" CHECK ("incident_costs"."amount_minor" > 0),
	CONSTRAINT "incident_costs_currency_valid" CHECK ("incident_costs"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "incident_costs_withdrawal_valid" CHECK (("incident_costs"."withdrawn_by" is null) = ("incident_costs"."withdrawn_at" is null))
);
--> statement-breakpoint
ALTER TABLE "incident_costs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "man_hours" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"hours_worked" numeric(12, 1) NOT NULL,
	"headcount_avg" numeric(12, 1),
	"source" text DEFAULT 'manual' NOT NULL,
	"source_note" text NOT NULL,
	"status" text DEFAULT 'provisional' NOT NULL,
	"entered_by" uuid NOT NULL,
	"entered_at" timestamp with time zone NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "man_hours_month_uq" UNIQUE("tenant_id","project_id","organisation_id","period_start"),
	CONSTRAINT "man_hours_month_start" CHECK (extract(day from "man_hours"."period_start") = 1),
	CONSTRAINT "man_hours_hours_valid" CHECK ("man_hours"."hours_worked" >= 0),
	CONSTRAINT "man_hours_headcount_valid" CHECK ("man_hours"."headcount_avg" >= 0),
	CONSTRAINT "man_hours_source_valid" CHECK ("man_hours"."source" in ('manual', 'timekeeping')),
	CONSTRAINT "man_hours_status_valid" CHECK ("man_hours"."status" in ('provisional', 'confirmed')),
	CONSTRAINT "man_hours_confirmation_valid" CHECK (("man_hours"."status" = 'confirmed') = ("man_hours"."confirmed_by" is not null and "man_hours"."confirmed_at" is not null)),
	CONSTRAINT "man_hours_second_person" CHECK ("man_hours"."confirmed_by" <> "man_hours"."entered_by")
);
--> statement-breakpoint
ALTER TABLE "man_hours" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_costs" ADD CONSTRAINT "incident_costs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_costs" ADD CONSTRAINT "incident_costs_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_costs" ADD CONSTRAINT "incident_costs_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_costs" ADD CONSTRAINT "incident_costs_bearing_fk" FOREIGN KEY ("tenant_id","bearing_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_costs" ADD CONSTRAINT "incident_costs_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "man_hours" ADD CONSTRAINT "man_hours_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "man_hours" ADD CONSTRAINT "man_hours_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "man_hours" ADD CONSTRAINT "man_hours_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "man_hours" ADD CONSTRAINT "man_hours_entered_by_fk" FOREIGN KEY ("tenant_id","entered_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "incident_costs_incident_idx" ON "incident_costs" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE INDEX "incident_costs_contract_idx" ON "incident_costs" USING btree ("tenant_id","contract_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_costs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_costs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_costs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_costs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_costs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "incident_costs" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "incident_costs"."tenant_id" and c.contract_id = "incident_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "incident_costs"."tenant_id" and c.contract_id = "incident_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "incident_costs" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "incident_costs"."tenant_id" and c.contract_id = "incident_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "incident_costs"."tenant_id" and c.contract_id = "incident_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "active_writer_insert" ON "incident_costs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "active_writer_update" ON "incident_costs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from participants p where p.tenant_id = "incident_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "man_hours" AS PERMISSIVE FOR ALL TO "pm_app" USING ("man_hours"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "man_hours"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("man_hours"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "man_hours"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "incident_costs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "man_hours" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Entries are written and corrected, never deleted: `has_cost` can then only be true.
GRANT SELECT, INSERT ON "incident_costs" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("cost_kind", "amount_minor", "currency", "incurred_on", "note", "language", "claim_status", "claim_reference", "withdrawn_by", "withdrawn_at", "updated_by", "updated_at", "row_version") ON "incident_costs" TO "pm_app";
--> statement-breakpoint
-- The incident says only that a cost exists (design 04-hse-incidents §3.9). The database says it,
-- in the transaction of the entry, and nothing takes it back.
CREATE FUNCTION "incident_has_a_cost"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	UPDATE public.incidents SET has_cost = true WHERE id = NEW.incident_id AND NOT has_cost;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "incident_costs_mark_incident" AFTER INSERT ON "incident_costs"
	FOR EACH ROW EXECUTE FUNCTION "incident_has_a_cost"();
--> statement-breakpoint
CREATE FUNCTION "incident_keeps_its_cost_mark"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'has_cost is never taken back' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "incidents_keep_cost_mark" BEFORE UPDATE OF "has_cost" ON "incidents"
	FOR EACH ROW WHEN (OLD.has_cost AND NOT NEW.has_cost)
	EXECUTE FUNCTION "incident_keeps_its_cost_mark"();
--> statement-breakpoint
-- Hours are corrected and confirmed, never deleted.
GRANT SELECT, INSERT ON "man_hours" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("hours_worked", "headcount_avg", "source_note", "status", "entered_by", "entered_at", "confirmed_by", "confirmed_at", "row_version") ON "man_hours" TO "pm_app";
