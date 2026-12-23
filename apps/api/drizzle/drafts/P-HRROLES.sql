-- hr_officer and timekeeper_hr become roles a person can hold in a company (RULINGS 29). They stay
-- roles of a project seat too, so `project_member_roles` is not touched.
-- Rollback/restore: delete the rows of the two keys, then put the constraint back with the first
-- three keys only.
ALTER TABLE "organisation_member_roles" DROP CONSTRAINT "organisation_member_roles_role_key_valid";--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_role_key_valid" CHECK ("organisation_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin', 'hr_officer', 'timekeeper_hr'));
