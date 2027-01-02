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
