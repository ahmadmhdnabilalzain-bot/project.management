-- Payment certificates of a main contract (P-CERT, design docs/design/commercial.md, C-7). Below
-- the generated part: forced row security, the rules the database holds itself and column grants.
CREATE TABLE "payment_certificate" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"certificate_no" integer NOT NULL,
	"period_end" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"approved_variations_minor" bigint DEFAULT 0 NOT NULL,
	"variations_valued_minor" bigint DEFAULT 0 NOT NULL,
	"materials_invoices_minor" bigint DEFAULT 0 NOT NULL,
	"materials_rate_bp" integer DEFAULT 0 NOT NULL,
	"other_additions_minor" bigint DEFAULT 0 NOT NULL,
	"advance_paid_minor" bigint DEFAULT 0 NOT NULL,
	"back_charges_minor" bigint DEFAULT 0 NOT NULL,
	"other_deductions_minor" bigint DEFAULT 0 NOT NULL,
	"contract_sum_minor" bigint DEFAULT 0 NOT NULL,
	"retention_bp" integer,
	"retention_cap_bp" integer,
	"adjusted_sum_minor" bigint DEFAULT 0 NOT NULL,
	"measured_minor" bigint DEFAULT 0 NOT NULL,
	"materials_minor" bigint DEFAULT 0 NOT NULL,
	"gross_minor" bigint DEFAULT 0 NOT NULL,
	"retention_minor" bigint DEFAULT 0 NOT NULL,
	"advance_recovered_minor" bigint DEFAULT 0 NOT NULL,
	"net_valuation_minor" bigint DEFAULT 0 NOT NULL,
	"previously_certified_minor" bigint DEFAULT 0 NOT NULL,
	"net_this_period_minor" bigint DEFAULT 0 NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_by" uuid,
	"issued_at" timestamp with time zone,
	CONSTRAINT "payment_certificate_no_uq" UNIQUE("tenant_id","owner_org_id","contract_id","certificate_no"),
	CONSTRAINT "payment_certificate_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "payment_certificate_status_valid" CHECK ("payment_certificate"."status" in ('draft', 'issued')),
	CONSTRAINT "payment_certificate_issue_recorded" CHECK (("payment_certificate"."status" = 'issued') = ("payment_certificate"."issued_at" is not null) and ("payment_certificate"."issued_at" is null) = ("payment_certificate"."issued_by" is null)),
	CONSTRAINT "payment_certificate_no_positive" CHECK ("payment_certificate"."certificate_no" >= 1),
	CONSTRAINT "payment_certificate_currency" CHECK ("payment_certificate"."currency" = 'AED')
);
--> statement-breakpoint
ALTER TABLE "payment_certificate" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "payment_certificate_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"certificate_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"lineage_id" uuid NOT NULL,
	"sort_no" integer NOT NULL,
	"item_no" text NOT NULL,
	"description_en" text NOT NULL,
	"description_ar" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"measured" boolean NOT NULL,
	"price_minor" bigint,
	"done_quantity" numeric(18, 4),
	"complete_bp" integer,
	"value_minor" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "payment_certificate_line_item_uq" UNIQUE("tenant_id","certificate_id","item_id"),
	CONSTRAINT "payment_certificate_line_progress_of_its_kind" CHECK (case when "payment_certificate_line"."measured" then "payment_certificate_line"."complete_bp" is null else "payment_certificate_line"."done_quantity" is null end),
	CONSTRAINT "payment_certificate_line_quantity_range" CHECK ("payment_certificate_line"."done_quantity" >= 0),
	CONSTRAINT "payment_certificate_line_share_range" CHECK ("payment_certificate_line"."complete_bp" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "payment_certificate_line" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_certificate" ADD CONSTRAINT "payment_certificate_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_certificate" ADD CONSTRAINT "payment_certificate_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_certificate" ADD CONSTRAINT "payment_certificate_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","owner_org_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_certificate_line" ADD CONSTRAINT "payment_certificate_line_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_certificate_line" ADD CONSTRAINT "payment_certificate_line_certificate_fk" FOREIGN KEY ("tenant_id","project_id","certificate_id","owner_org_id") REFERENCES "public"."payment_certificate"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_certificate_one_draft_uq" ON "payment_certificate" USING btree ("tenant_id","owner_org_id","contract_id") WHERE "payment_certificate"."status" = 'draft';
--> statement-breakpoint
CREATE INDEX "payment_certificate_list_idx" ON "payment_certificate" USING btree ("tenant_id","project_id","created_at");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_certificate" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "payment_certificate" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_certificate_line" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "payment_certificate_line" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "payment_certificate" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_certificate_line" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- An issued certificate is a record of what was claimed: neither it nor its lines change again.
CREATE FUNCTION pm_payment_certificate_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a certificate starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_certificate_step';
    END IF;
  ELSIF OLD.status = 'issued' THEN
    RAISE EXCEPTION 'an issued certificate does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_certificate_issued';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "payment_certificate_guard" BEFORE INSERT OR UPDATE ON "payment_certificate"
  FOR EACH ROW EXECUTE FUNCTION pm_payment_certificate_guard();
--> statement-breakpoint
CREATE FUNCTION pm_payment_certificate_line_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payment_certificate
             WHERE id = NEW.certificate_id AND status = 'issued') THEN
    RAISE EXCEPTION 'an issued certificate does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_certificate_issued';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "payment_certificate_line_guard" BEFORE INSERT OR UPDATE ON "payment_certificate_line"
  FOR EACH ROW EXECUTE FUNCTION pm_payment_certificate_line_guard();
--> statement-breakpoint
GRANT SELECT, INSERT ON "payment_certificate", "payment_certificate_line" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("period_end", "status", "approved_variations_minor", "variations_valued_minor", "materials_invoices_minor", "materials_rate_bp", "other_additions_minor", "advance_paid_minor", "back_charges_minor", "other_deductions_minor", "contract_sum_minor", "retention_bp", "retention_cap_bp", "adjusted_sum_minor", "measured_minor", "materials_minor", "gross_minor", "retention_minor", "advance_recovered_minor", "net_valuation_minor", "previously_certified_minor", "net_this_period_minor", "row_version", "issued_by", "issued_at") ON "payment_certificate" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("done_quantity", "complete_bp", "value_minor") ON "payment_certificate_line" TO "pm_app";
