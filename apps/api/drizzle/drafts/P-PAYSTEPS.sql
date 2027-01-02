-- P-PAYSTEPS: the steps of a pay run and who takes them (design payroll.md section 9), and the two
-- pay jobs that a company appoints. Number it after P-PAYRUN and P-ACCROLES: it changes both.
--
-- Additive on "pay_run": four columns and three checks. No route wrote a run before this, so no
-- row exists that the checks could refuse.
--
-- Rollback: revert the code and leave the columns. To remove the two roles, delete their rows and
-- run the constraint and the function of P-ACCROLES again.
ALTER TABLE "pay_run" ADD COLUMN "calculated_by" uuid;--> statement-breakpoint
ALTER TABLE "pay_run" ADD COLUMN "submitted_by" uuid;--> statement-breakpoint
ALTER TABLE "pay_run" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "pay_run" ADD COLUMN "return_reason" text;--> statement-breakpoint
ALTER TABLE "pay_run" ADD CONSTRAINT "pay_run_submitter_named" CHECK ("pay_run"."status" in ('draft', 'calculated') or "pay_run"."submitted_by" is not null);--> statement-breakpoint
ALTER TABLE "pay_run" ADD CONSTRAINT "pay_run_second_person" CHECK ("pay_run"."status" in ('draft', 'calculated', 'in_review') or ("pay_run"."approved_by" is not null and "pay_run"."approved_by" is distinct from "pay_run"."submitted_by" and "pay_run"."approved_by" is distinct from "pay_run"."calculated_by"));--> statement-breakpoint
ALTER TABLE "pay_run" ADD CONSTRAINT "pay_run_return_reason_length" CHECK ("pay_run"."return_reason" is null or char_length("pay_run"."return_reason") between 1 and 500);--> statement-breakpoint
GRANT UPDATE ("calculated_by", "submitted_by", "approved_by", "return_reason") ON "pay_run" TO "pm_app";--> statement-breakpoint
ALTER TABLE "organisation_member_roles" DROP CONSTRAINT "organisation_member_roles_role_key_valid";--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_role_key_valid" CHECK ("organisation_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin', 'hr_officer', 'timekeeper_hr', 'finance_manager', 'developer_finance', 'consultant_finance', 'tax_officer', 'contractor_hr', 'wps_submitter'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "membership_staff_roles_leave_first"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM organisation_member_roles r
     WHERE r.tenant_id = OLD.tenant_id AND r.membership_id = OLD.id
       AND r.role_key IN (
         'hr_officer', 'timekeeper_hr',
         'finance_manager', 'developer_finance', 'consultant_finance', 'tax_officer',
         'contractor_hr', 'wps_submitter'))
  THEN
    RAISE EXCEPTION 'take the staff roles of this member away before ending the membership'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_staff_roles_first';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- What was sent to the bank stays. A rejection opens the run again and a new calculation replaces
-- its lines, so marking a run sent first copies them. The copy is only ever added to.
CREATE TABLE "pay_line_sent" (
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"run_version" integer NOT NULL,
	"line_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"sealed" "bytea" NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_line_sent_pk" PRIMARY KEY("tenant_id","run_id","run_version","line_id")
);
--> statement-breakpoint
ALTER TABLE "pay_line_sent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_line_sent" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pay_line_sent" ADD CONSTRAINT "pay_line_sent_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_line_sent" ADD CONSTRAINT "pay_line_sent_run_fk" FOREIGN KEY ("tenant_id","owner_org_id","run_id") REFERENCES "public"."pay_run"("tenant_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_line_sent" AS PERMISSIVE FOR ALL TO "pm_app" USING ("pay_line_sent"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("pay_line_sent"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "pay_line_sent" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("pay_line_sent"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("pay_line_sent"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "pay_line_sent" TO "pm_app";--> statement-breakpoint
CREATE FUNCTION "public"."pay_run_keep_sent"() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
	INSERT INTO public.pay_line_sent
		(tenant_id, owner_org_id, run_id, run_version, line_id, worker_id, person_id, sealed)
	SELECT l.tenant_id, l.owner_org_id, l.run_id, OLD.row_version, l.id, l.worker_id, l.person_id, l.sealed
		FROM public.pay_line l
		WHERE l.tenant_id = NEW.tenant_id AND l.owner_org_id = NEW.owner_org_id AND l.run_id = NEW.id;
	RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "pay_run_keep_sent" AFTER UPDATE OF "status" ON "pay_run"
FOR EACH ROW WHEN (NEW.status = 'submitted' AND OLD.status = 'approved')
EXECUTE FUNCTION "public"."pay_run_keep_sent"();
