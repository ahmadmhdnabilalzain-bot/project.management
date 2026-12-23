CREATE TABLE "payment_claim" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"claim_no" integer NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"stage" text DEFAULT 'draft' NOT NULL,
	"due_on" date,
	"paid_on" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_claim_number_uq" UNIQUE("tenant_id","contract_id","claim_no"),
	CONSTRAINT "payment_claim_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "payment_claim_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "payment_claim_number_positive" CHECK ("payment_claim"."claim_no" >= 1),
	CONSTRAINT "payment_claim_period_ordered" CHECK ("payment_claim"."period_from" <= "payment_claim"."period_to"),
	CONSTRAINT "payment_claim_stage_valid" CHECK ("payment_claim"."stage" in ('draft', 'submitted', 'under_review', 'certified', 'client_query', 'client_approved', 'returned', 'paid')),
	CONSTRAINT "payment_claim_paid_has_date" CHECK (("payment_claim"."stage" = 'paid') = ("payment_claim"."paid_on" is not null))
);
--> statement-breakpoint
ALTER TABLE "payment_claim" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_claim_amount" (
	"claim_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_claim_amount_not_negative" CHECK ("payment_claim_amount"."amount_minor" >= 0),
	CONSTRAINT "payment_claim_amount_currency" CHECK ("payment_claim_amount"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "payment_claim_amount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_claim_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"reminder" text NOT NULL,
	"due_on" date NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_claim_notice_once_uq" UNIQUE("tenant_id","claim_id","reminder","due_on"),
	CONSTRAINT "payment_claim_notice_reminder_valid" CHECK ("payment_claim_notice"."reminder" in ('due_soon', 'late'))
);
--> statement-breakpoint
ALTER TABLE "payment_claim_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payment_claim_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"stage_from" text,
	"stage_to" text NOT NULL,
	"actor_org_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"note" text,
	"due_on" date,
	"corrects_seq" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_claim_step_seq_uq" UNIQUE("tenant_id","claim_id","seq"),
	CONSTRAINT "payment_claim_step_kind_valid" CHECK ("payment_claim_step"."kind" in ('submit', 'accept', 'return', 'certify', 'approve', 'query', 'answer', 'revise', 'record_payment', 'correct', 'create', 'change_due')),
	CONSTRAINT "payment_claim_step_note_length" CHECK (length("payment_claim_step"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "payment_claim_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_amount" ADD CONSTRAINT "payment_claim_amount_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_amount" ADD CONSTRAINT "payment_claim_amount_claim_fk" FOREIGN KEY ("tenant_id","project_id","claim_id","owner_org_id") REFERENCES "public"."payment_claim"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_notice" ADD CONSTRAINT "payment_claim_notice_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_notice" ADD CONSTRAINT "payment_claim_notice_claim_fk" FOREIGN KEY ("tenant_id","project_id","claim_id") REFERENCES "public"."payment_claim"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_step" ADD CONSTRAINT "payment_claim_step_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_claim_step" ADD CONSTRAINT "payment_claim_step_claim_fk" FOREIGN KEY ("tenant_id","project_id","claim_id") REFERENCES "public"."payment_claim"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_claim_amount_owner_idx" ON "payment_claim_amount" USING btree ("tenant_id","project_id","owner_org_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_claim" AS PERMISSIVE FOR ALL TO "pm_app" USING ("payment_claim"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("payment_claim"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "payment_claim" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("payment_claim"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "payment_claim"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "payment_claim"."tenant_id"
        and "record_party_grant"."project_id" = "payment_claim"."project_id"
        and "record_party_grant"."record_type" = 'payment_claim'
        and "record_party_grant"."record_id" = "payment_claim"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("payment_claim"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "payment_claim" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("payment_claim"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "payment_claim" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "payment_claim" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "payment_claim" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_claim_amount" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "payment_claim_amount" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_claim_notice" AS PERMISSIVE FOR ALL TO "pm_app" USING ("payment_claim_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("payment_claim_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "payment_claim_notice" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("payment_claim_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "payment_claim_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "payment_claim_notice"."tenant_id"
        and "record_party_grant"."project_id" = "payment_claim_notice"."project_id"
        and "record_party_grant"."record_type" = 'payment_claim'
        and "record_party_grant"."record_id" = "payment_claim_notice"."claim_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("payment_claim_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "payment_claim_notice"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "payment_claim_notice"."tenant_id"
        and "record_party_grant"."project_id" = "payment_claim_notice"."project_id"
        and "record_party_grant"."record_type" = 'payment_claim'
        and "record_party_grant"."record_id" = "payment_claim_notice"."claim_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "payment_claim_notice" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "payment_claim_notice" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "payment_claim_notice" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "payment_claim_step" AS PERMISSIVE FOR ALL TO "pm_app" USING ("payment_claim_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("payment_claim_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "payment_claim_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "payment_claim_step" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("payment_claim_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "payment_claim_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "payment_claim_step"."tenant_id"
        and "record_party_grant"."project_id" = "payment_claim_step"."project_id"
        and "record_party_grant"."record_type" = 'payment_claim'
        and "record_party_grant"."record_id" = "payment_claim_step"."claim_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("payment_claim_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "payment_claim_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "payment_claim_step"."tenant_id"
        and "record_party_grant"."project_id" = "payment_claim_step"."project_id"
        and "record_party_grant"."record_type" = 'payment_claim'
        and "record_party_grant"."record_id" = "payment_claim_step"."claim_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "payment_claim_step" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "payment_claim_step" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "payment_claim_step" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "claim_due_for_tick" ON "payment_claim" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("payment_claim"."stage" not in ('draft', 'paid') and "payment_claim"."due_on" is not null);--> statement-breakpoint
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id");--> statement-breakpoint
-- A claim is raised by the contractor of a main contract, under that contract: never a subcontract
-- claim, whoever writes.
CREATE FUNCTION "payment_claim_is_of_the_main_contractor"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM contract c
      JOIN contract_party p ON p.tenant_id = c.tenant_id AND p.contract_id = c.id AND p.role = 'contractor'
      JOIN participants s ON s.tenant_id = p.tenant_id AND s.id = p.participant_id
     WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.contract_id AND c.kind = 'main'
       AND s.organisation_id = NEW.owner_org_id
  ) THEN
    RAISE EXCEPTION 'A payment claim is raised by the contractor of a main contract.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_claim_main_contractor';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "payment_claim_main_contractor" BEFORE INSERT ON "payment_claim"
FOR EACH ROW EXECUTE FUNCTION "payment_claim_is_of_the_main_contractor"();--> statement-breakpoint
CREATE TRIGGER "payment_claim_bump_row_version" BEFORE UPDATE ON "payment_claim"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "payment_claim_amount_bump_row_version" BEFORE UPDATE ON "payment_claim_amount"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "payment_claim" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('payment_claim'::regclass, 'payment_claim');--> statement-breakpoint
ALTER TABLE "payment_claim_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('payment_claim_step'::regclass, 'payment_claim', 'claim_id');--> statement-breakpoint
ALTER TABLE "payment_claim_notice" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('payment_claim_notice'::regclass, 'payment_claim', 'claim_id');--> statement-breakpoint
ALTER TABLE "payment_claim_amount" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "payment_claim", "payment_claim_step", "payment_claim_notice" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("stage", "due_on", "paid_on") ON "payment_claim" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "payment_claim_amount" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "amount_minor", "updated_by", "updated_at") ON "payment_claim_amount" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "owner_org_id", "due_on", "stage") ON "payment_claim" TO "pm_timer";
--> statement-breakpoint
CREATE POLICY "claim_notice_for_tick" ON "payment_claim_notice" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);--> statement-breakpoint
GRANT SELECT ("tenant_id", "claim_id", "reminder", "due_on") ON "payment_claim_notice" TO "pm_timer";
