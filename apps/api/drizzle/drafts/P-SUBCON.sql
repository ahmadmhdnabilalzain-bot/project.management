-- Subcontract terms and back-charges (P-SUBCON, design docs/design/commercial.md, C-6). Below the
-- generated part: forced row security, the rules the database holds itself and column grants.
CREATE TABLE "back_charge" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'raised' NOT NULL,
	"cause" text NOT NULL,
	"evidence" text NOT NULL,
	"costed_basis" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"notified_on" date,
	"response_due_on" date,
	"answered_on" date,
	"answer_note" text,
	"agreed_amount_minor" bigint,
	"withdrawn_reason" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "back_charge_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "back_charge_status_valid" CHECK ("back_charge"."status" in ('raised', 'notified', 'agreed', 'disputed', 'withdrawn')),
	CONSTRAINT "back_charge_currency_valid" CHECK ("back_charge"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "back_charge_amount_positive" CHECK ("back_charge"."amount_minor" > 0),
	CONSTRAINT "back_charge_cause_length" CHECK (length("back_charge"."cause") between 1 and 2000),
	CONSTRAINT "back_charge_evidence_length" CHECK (length("back_charge"."evidence") between 1 and 2000),
	CONSTRAINT "back_charge_basis_length" CHECK (length("back_charge"."costed_basis") between 1 and 2000),
	CONSTRAINT "back_charge_agreed_amount" CHECK (("back_charge"."status" = 'agreed') = ("back_charge"."agreed_amount_minor" is not null)),
	CONSTRAINT "back_charge_agreed_within" CHECK (coalesce("back_charge"."agreed_amount_minor", 1) between 1 and "back_charge"."amount_minor"),
	CONSTRAINT "back_charge_notice_given" CHECK ("back_charge"."status" not in ('notified', 'agreed', 'disputed') or "back_charge"."notified_on" is not null),
	CONSTRAINT "back_charge_answer_recorded" CHECK ("back_charge"."status" not in ('agreed', 'disputed') or num_nonnulls("back_charge"."answered_on", "back_charge"."answer_note") = 2),
	CONSTRAINT "back_charge_withdrawn_reason" CHECK (("back_charge"."status" = 'withdrawn') = ("back_charge"."withdrawn_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "back_charge" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subcontract_term" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer NOT NULL,
	"pricing" text NOT NULL,
	"scope" text NOT NULL,
	"pay_when_paid" boolean NOT NULL,
	"long_stop_days" integer,
	"back_charge_response_days" integer,
	CONSTRAINT "subcontract_term_version_uq" UNIQUE("tenant_id","contract_id","version"),
	CONSTRAINT "subcontract_term_pricing_valid" CHECK ("subcontract_term"."pricing" in ('lump_sum', 're_measured', 'labour_only')),
	CONSTRAINT "subcontract_term_scope_length" CHECK (length("subcontract_term"."scope") between 1 and 2000),
	CONSTRAINT "subcontract_term_long_stop" CHECK ("subcontract_term"."pay_when_paid" = ("subcontract_term"."long_stop_days" is not null)),
	CONSTRAINT "subcontract_term_days_valid" CHECK (coalesce("subcontract_term"."long_stop_days", 1) between 1 and 365 and coalesce("subcontract_term"."back_charge_response_days", 1) between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "subcontract_term" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "back_charge" ADD CONSTRAINT "back_charge_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "back_charge" ADD CONSTRAINT "back_charge_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_term" ADD CONSTRAINT "subcontract_term_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subcontract_term" ADD CONSTRAINT "subcontract_term_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "back_charge_contract_idx" ON "back_charge" USING btree ("tenant_id","project_id","contract_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "back_charge" AS PERMISSIVE FOR ALL TO "pm_app" USING ("back_charge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "back_charge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("back_charge"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "back_charge"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "back_charge" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "back_charge" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_insert" ON "back_charge" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_update" ON "back_charge" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "back_charge"."tenant_id" and c.contract_id = "back_charge"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "back_charge"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "subcontract_term" AS PERMISSIVE FOR ALL TO "pm_app" USING ("subcontract_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontract_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("subcontract_term"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "subcontract_term"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "subcontract_term" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "subcontract_term" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_insert" ON "subcontract_term" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_employer_update" ON "subcontract_term" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "subcontract_term"."tenant_id" and c.contract_id = "subcontract_term"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "subcontract_term"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "subcontract_term" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "back_charge" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Terms and charges hang on a subcontract, never on a main contract or another kind.
CREATE FUNCTION pm_subcontract_kind_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM contract WHERE id = NEW.contract_id AND kind = 'subcontract') THEN
    RAISE EXCEPTION 'this contract is not a subcontract'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subcontract_kind';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "subcontract_term_kind" BEFORE INSERT ON "subcontract_term"
  FOR EACH ROW EXECUTE FUNCTION pm_subcontract_kind_guard();--> statement-breakpoint
CREATE TRIGGER "back_charge_kind" BEFORE INSERT ON "back_charge"
  FOR EACH ROW EXECUTE FUNCTION pm_subcontract_kind_guard();--> statement-breakpoint
-- A back-charge starts raised and moves one way. What was charged is fixed by the notice; an agreed
-- or withdrawn charge changes no more.
CREATE FUNCTION pm_back_charge_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'raised' THEN
      RAISE EXCEPTION 'a back-charge starts as raised'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'back_charge_step';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('agreed', 'withdrawn') OR (OLD.status <> NEW.status AND NOT (
    OLD.status || '>' || NEW.status = ANY (ARRAY['raised>notified', 'raised>withdrawn',
      'notified>agreed', 'notified>disputed', 'notified>withdrawn', 'disputed>agreed',
      'disputed>withdrawn']))) THEN
    RAISE EXCEPTION 'this step cannot be taken from %', OLD.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'back_charge_step';
  END IF;
  IF (OLD.status <> 'raised' OR NEW.status <> 'raised')
     AND (NEW.cause, NEW.evidence, NEW.costed_basis, NEW.amount_minor, NEW.currency)
       IS DISTINCT FROM (OLD.cause, OLD.evidence, OLD.costed_basis, OLD.amount_minor, OLD.currency)
  THEN
    RAISE EXCEPTION 'what was charged is fixed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'back_charge_frozen';
  END IF;
  -- The day of the notice is written once: a later step never moves it.
  IF OLD.notified_on IS NOT NULL
     AND (NEW.notified_on, NEW.response_due_on) IS DISTINCT FROM (OLD.notified_on, OLD.response_due_on)
  THEN
    RAISE EXCEPTION 'the notice of a back-charge is fixed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'back_charge_frozen';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "back_charge_guard" BEFORE INSERT OR UPDATE ON "back_charge"
  FOR EACH ROW EXECUTE FUNCTION pm_back_charge_guard();--> statement-breakpoint
CREATE TRIGGER "back_charge_bump_row_version" BEFORE UPDATE ON "back_charge"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
GRANT SELECT, INSERT ON "subcontract_term", "back_charge" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "cause", "evidence", "costed_basis", "amount_minor", "currency", "notified_on", "response_due_on", "answered_on", "answer_note", "agreed_amount_minor", "withdrawn_reason", "updated_at") ON "back_charge" TO "pm_app";
