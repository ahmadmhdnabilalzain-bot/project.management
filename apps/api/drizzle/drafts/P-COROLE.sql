-- Company roles (RULINGS 15): who holds what in a company, and which company is the host.
ALTER TABLE "organisations" ADD COLUMN "tenant_owned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_one_tenant_owned" ON "organisations" USING btree ("tenant_id") WHERE "organisations"."tenant_owned";--> statement-breakpoint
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
