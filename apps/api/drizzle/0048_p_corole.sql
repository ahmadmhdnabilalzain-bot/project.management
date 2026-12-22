-- Company roles (RULINGS 15): who holds what in a company, and which company is the host.
ALTER TABLE "organisations" ADD COLUMN "tenant_owned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_one_tenant_owned" ON "organisations" USING btree ("tenant_id") WHERE "organisations"."tenant_owned";--> statement-breakpoint
-- A company role is never a role of a project seat. A database that holds such a row is stopped
-- here, in words an operator can act on, and the migrator keeps nothing of this file. The check is
-- the constraint itself: it reads every row, while a query of the migrator is under row security.
DO $$
BEGIN
  ALTER TABLE public.project_member_roles ADD CONSTRAINT "project_member_roles_not_company_role"
    CHECK (not ("project_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin')));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'project_member_roles holds a company role (tenant_admin, read_only_auditor or organisation_admin). Nothing was changed. Delete those rows, then migrate again; the roles are given to a company membership.'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'project_member_roles_not_company_role';
END
$$;--> statement-breakpoint
-- The host mark opens the whole installation: only the operator's login sets it, and the company
-- that carries it stays.
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_tenant_owned_live" CHECK (not "organisations"."tenant_owned" or "organisations"."deleted_at" is null);--> statement-breakpoint
CREATE FUNCTION "organisation_host_mark_by_operator"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.tenant_owned AND (TG_OP = 'INSERT' OR NOT OLD.tenant_owned)
     AND NOT pg_has_role(current_user, 'pm_migrator', 'MEMBER')
  THEN
    RAISE EXCEPTION 'the host company is marked by the operator alone'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'organisations_tenant_owned_operator';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "organisations_tenant_owned_operator" BEFORE INSERT OR UPDATE OF "tenant_owned" ON "organisations"
  FOR EACH ROW EXECUTE FUNCTION "organisation_host_mark_by_operator"();--> statement-breakpoint
CREATE FUNCTION "organisation_host_is_kept"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'the host company of a tenant cannot be deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'organisations_tenant_owned_kept';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "organisations_tenant_owned_kept" BEFORE DELETE ON "organisations"
  FOR EACH ROW WHEN (OLD.tenant_owned) EXECUTE FUNCTION "organisation_host_is_kept"();--> statement-breakpoint
-- A company role hangs on a membership, so a membership never moves to another person or company.
CREATE FUNCTION "membership_holder_stays"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
  THEN
    RAISE EXCEPTION 'a membership never moves to another person or company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_holder_stays';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "memberships_holder_stays" BEFORE UPDATE OF "user_id", "organisation_id" ON "memberships"
  FOR EACH ROW EXECUTE FUNCTION "membership_holder_stays"();--> statement-breakpoint
CREATE FUNCTION "organisation_tenant_owned_stays"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.tenant_owned AND NOT NEW.tenant_owned THEN
    RAISE EXCEPTION 'the host company of a tenant is never changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organisations_tenant_owned_stays';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "organisations_tenant_owned_stays" BEFORE UPDATE OF "tenant_owned" ON "organisations"
  FOR EACH ROW EXECUTE FUNCTION "organisation_tenant_owned_stays"();--> statement-breakpoint
CREATE TABLE "organisation_member_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "organisation_member_roles_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "organisation_member_roles_role_key_valid" CHECK ("organisation_member_roles"."role_key" in ('tenant_admin', 'read_only_auditor', 'organisation_admin'))
);--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_member_roles" ADD CONSTRAINT "organisation_member_roles_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_member_roles_member_role_unique" ON "organisation_member_roles" USING btree ("tenant_id","membership_id","role_key");--> statement-breakpoint
CREATE INDEX "organisation_member_roles_tenant_id_idx" ON "organisation_member_roles" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "organisation_member_roles" AS PERMISSIVE FOR ALL TO public USING ("organisation_member_roles"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("organisation_member_roles"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE FUNCTION "organisation_member_role_needs_host"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.role_key IN ('tenant_admin', 'read_only_auditor') AND NOT EXISTS (
    SELECT 1 FROM memberships m
    JOIN organisations o ON o.tenant_id = m.tenant_id AND o.id = m.organisation_id
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.membership_id AND o.tenant_owned)
  THEN
    RAISE EXCEPTION 'this role is held in the host company only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organisation_member_roles_host_only';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "organisation_member_roles_host_only" BEFORE INSERT OR UPDATE ON "organisation_member_roles"
  FOR EACH ROW EXECUTE FUNCTION "organisation_member_role_needs_host"();--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "organisation_member_roles" TO "pm_app";
