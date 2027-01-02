-- M07-7a: the cost of a non-conformance report (design 04-quality §2.6, G-24). It needs the
-- tables of M07-4a, so it is numbered after it. Generated from ncr/persistence/schema.ts, then the
-- trigger and the grants. Restore: before a decision is recorded, drop the two tables and the
-- function; after one, restore the pre-migration backup.
CREATE TABLE "ncr_cost_deciders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ncr_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"path" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ncr_cost_deciders_path_valid" CHECK ("ncr_cost_deciders"."path" in ('contract', 'no_contract'))
);
--> statement-breakpoint
ALTER TABLE "ncr_cost_deciders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "ncr_costs" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ncr_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"no_charge_basis" text,
	"reason" text NOT NULL,
	"trace_salt" text NOT NULL,
	"estimated_cost_minor" bigint,
	"currency" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ncr_costs_pk" PRIMARY KEY("tenant_id","ncr_id"),
	CONSTRAINT "ncr_costs_decision_valid" CHECK ("ncr_costs"."decision" in ('none_required', 'estimated')),
	CONSTRAINT "ncr_costs_basis_valid" CHECK ("ncr_costs"."no_charge_basis" in ('rework_at_own_cost', 'accepted_as_is', 'rejected')),
	CONSTRAINT "ncr_costs_reason_present" CHECK (length(btrim("ncr_costs"."reason")) > 0),
	CONSTRAINT "ncr_costs_salt_complete" CHECK (length("ncr_costs"."trace_salt") = 64),
	CONSTRAINT "ncr_costs_amount_not_negative" CHECK ("ncr_costs"."estimated_cost_minor" >= 0),
	CONSTRAINT "ncr_costs_currency_valid" CHECK ("ncr_costs"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "ncr_costs_amount_has_currency" CHECK (("ncr_costs"."estimated_cost_minor" is null) = ("ncr_costs"."currency" is null)),
	CONSTRAINT "ncr_costs_estimate_has_amount" CHECK (("ncr_costs"."decision" = 'estimated') = ("ncr_costs"."estimated_cost_minor" is not null)),
	CONSTRAINT "ncr_costs_no_charge_has_basis" CHECK (("ncr_costs"."decision" = 'none_required') = ("ncr_costs"."no_charge_basis" is not null))
);
--> statement-breakpoint
ALTER TABLE "ncr_costs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ncr_cost_deciders" ADD CONSTRAINT "ncr_cost_deciders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_cost_deciders" ADD CONSTRAINT "ncr_cost_deciders_ncr_fk" FOREIGN KEY ("tenant_id","project_id","ncr_id") REFERENCES "public"."ncrs"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_cost_deciders" ADD CONSTRAINT "ncr_cost_deciders_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_costs" ADD CONSTRAINT "ncr_costs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_costs" ADD CONSTRAINT "ncr_costs_ncr_fk" FOREIGN KEY ("tenant_id","project_id","ncr_id") REFERENCES "public"."ncrs"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_costs" ADD CONSTRAINT "ncr_costs_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ncr_costs" ADD CONSTRAINT "ncr_costs_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ncr_cost_deciders" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ncr_cost_deciders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_cost_deciders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ncr_cost_deciders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_cost_deciders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ncr_costs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ncr_costs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_costs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ncr_costs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_costs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "ncr_costs" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_money_side" ON "ncr_costs" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_employer_insert" ON "ncr_costs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "con_employer_update" ON "ncr_costs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "ncr_costs"."tenant_id" and c.contract_id = "ncr_costs"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "ncr_costs"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
ALTER TABLE "ncr_cost_deciders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ncr_costs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The amount of a closed or withdrawn report is history.
CREATE FUNCTION "ncr_cost_needs_open_report"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.ncrs n
		 WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.ncr_id
		   AND n.status IN ('draft', 'closed', 'effectiveness_checked', 'void')
	) THEN
		RAISE EXCEPTION 'this report takes no cost decision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ncr_cost_deciders_open_report" BEFORE INSERT ON "ncr_cost_deciders"
	FOR EACH ROW EXECUTE FUNCTION "ncr_cost_needs_open_report"();--> statement-breakpoint
CREATE TRIGGER "ncr_costs_open_report" BEFORE INSERT OR UPDATE ON "ncr_costs"
	FOR EACH ROW EXECUTE FUNCTION "ncr_cost_needs_open_report"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "ncr_costs" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("decision", "no_charge_basis", "reason", "estimated_cost_minor", "currency", "decided_by", "decided_at") ON "ncr_costs" TO "pm_app";
--> statement-breakpoint
-- Who decided is never rewritten.
GRANT SELECT, INSERT ON "ncr_cost_deciders" TO "pm_app";
