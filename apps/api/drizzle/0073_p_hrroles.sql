-- hr_officer and timekeeper_hr become roles a person can hold in a company (RULINGS 29). They stay
-- roles of a project seat too, so `project_member_roles` is not touched.
-- Rollback/restore: delete the rows of the two keys, then put the constraint back with the first
-- three keys only.
ALTER TABLE "organisation_member_roles" DROP CONSTRAINT "organisation_member_roles_role_key_valid";--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_role_key_valid" CHECK ("organisation_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin', 'hr_officer', 'timekeeper_hr'));--> statement-breakpoint
-- A member who is deactivated or removed never comes back with a staff role: the role is taken
-- away first, by the application, which records it in the audit log. This refuses any path that
-- forgets. Rollback: drop the trigger, then the function.
CREATE FUNCTION "membership_staff_roles_leave_first"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM organisation_member_roles r
     WHERE r.tenant_id = OLD.tenant_id AND r.membership_id = OLD.id
       AND r.role_key IN ('hr_officer', 'timekeeper_hr'))
  THEN
    RAISE EXCEPTION 'take the staff roles of this member away before ending the membership'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_staff_roles_first';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "memberships_staff_roles_first" BEFORE UPDATE OF "status", "deleted_at" ON "memberships"
  FOR EACH ROW
  WHEN (OLD.status = 'active' AND OLD.deleted_at IS NULL
        AND (NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL))
  EXECUTE FUNCTION "membership_staff_roles_leave_first"();
