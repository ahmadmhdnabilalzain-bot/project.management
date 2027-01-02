-- P-ACCROLES: the four finance roles can be held in a company, for its own books
-- (docs/design/company-accounts.md, section 8). A member who ends keeps none of them, like the
-- staff roles of P-HRROLES. The trigger of 0073 stays; only its function is replaced.
--
-- Rollback: delete the rows of the four keys, put the constraint back with the first five keys,
-- and run the function of 0073_p_hrroles again with CREATE OR REPLACE.
ALTER TABLE "organisation_member_roles" DROP CONSTRAINT "organisation_member_roles_role_key_valid";--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_role_key_valid" CHECK ("organisation_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin', 'hr_officer', 'timekeeper_hr', 'finance_manager', 'developer_finance', 'consultant_finance', 'tax_officer'));--> statement-breakpoint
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
         'finance_manager', 'developer_finance', 'consultant_finance', 'tax_officer'))
  THEN
    RAISE EXCEPTION 'take the staff roles of this member away before ending the membership'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_staff_roles_first';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
