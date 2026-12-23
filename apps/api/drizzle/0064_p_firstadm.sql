-- The operator's way into an installation (L-059): the first administrator. The function makes the
-- records only. The person gets a login by accepting an invitation, as everyone does (ADR-0011 D7).
--
-- Requires the role `pm_provisioning_definer` (NOLOGIN, `pm_migrator` a member), created by
-- infra/docker/postgres/init/01-roles.sql and infra/neon/01-app-roles.sql BEFORE this runs.
--
-- Rollback: DROP FUNCTION "install_first_admin"(text, text, text); DROP POLICY
-- "provisioning_create" ON "tenants"; put "organisation_host_mark_by_operator"() back as 0048
-- made it. No tenant data is changed.
--
-- Row security is already forced. The statement also tells the snapshot check which table this
-- draft changes: a policy alone does not (RULINGS section 11).
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "provisioning_create" ON "tenants" AS PERMISSIVE FOR INSERT TO "pm_provisioning_definer" WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- The host company is now also marked by the first-administrator function, which runs as its owner.
CREATE OR REPLACE FUNCTION "organisation_host_mark_by_operator"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.tenant_owned AND (TG_OP = 'INSERT' OR NOT OLD.tenant_owned)
     AND current_user <> 'pm_provisioning_definer'
     AND NOT pg_has_role(current_user, 'pm_migrator', 'MEMBER')
  THEN
    RAISE EXCEPTION 'the host company is marked by the operator alone'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'organisations_tenant_owned_operator';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
-- Takes no tenant: it finds the one of the installation or makes it, and leaves it bound to the
-- transaction. A second run returns the same person while they have no login, so that the command
-- can issue their invitation again. `created` says whether this run added the person.
CREATE FUNCTION "install_first_admin"(p_company text, p_party_type text, p_display_name text)
  RETURNS TABLE (tenant_id uuid, user_id uuid, organisation_id uuid, created boolean)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_state text;
  v_tenant uuid;
  v_org uuid;
  v_org_name text;
  v_user uuid;
  v_pending record;
  v_membership uuid;
BEGIN
  -- Two runs take turns; the second one then sees what the first one made.
  PERFORM pg_advisory_xact_lock(hashtextextended('pm.install.first-admin', 0));
  v_state := public.installation_tenant_state();
  IF v_state = 'many' THEN
    RAISE EXCEPTION 'this database holds more than one tenant'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'provisioning_many_tenants';
  END IF;
  IF v_state = 'none' THEN
    v_tenant := gen_random_uuid();
    PERFORM set_config('app.tenant_id', v_tenant::text, true);
    INSERT INTO public.tenants (id, name) VALUES (v_tenant, p_company);
  ELSE
    v_tenant := public.installation_tenant_id();
    PERFORM set_config('app.tenant_id', v_tenant::text, true);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.organisation_member_roles r
      JOIN public.memberships m ON m.tenant_id = r.tenant_id AND m.id = r.membership_id
      JOIN public.users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
     WHERE r.tenant_id = v_tenant AND r.role_key = 'tenant_admin' AND u.identity_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an administrator already exists'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'provisioning_admin_exists';
  END IF;

  SELECT o.id, o.legal_name_en INTO v_org, v_org_name
    FROM public.organisations o WHERE o.tenant_id = v_tenant AND o.tenant_owned;
  SELECT u.id AS user_id, u.display_name INTO v_pending
    FROM public.organisation_member_roles r
    JOIN public.memberships m ON m.tenant_id = r.tenant_id AND m.id = r.membership_id
    JOIN public.users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
   WHERE r.tenant_id = v_tenant AND r.role_key = 'tenant_admin'
     AND m.status = 'active' AND m.deleted_at IS NULL AND u.deleted_at IS NULL
   ORDER BY r.created_at, r.id LIMIT 1;

  IF v_org IS NOT NULL AND v_org_name <> p_company
     OR v_pending.user_id IS NOT NULL AND v_pending.display_name <> p_display_name
  THEN
    RAISE EXCEPTION 'the installation was started with another company or person'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'provisioning_request_differs';
  END IF;
  IF v_pending.user_id IS NOT NULL THEN
    RETURN QUERY SELECT v_tenant, v_pending.user_id, v_org, false;
    RETURN;
  END IF;

  IF v_org IS NULL THEN
    UPDATE public.organisations SET tenant_owned = true, updated_at = now(), version = version + 1
     WHERE id = (SELECT o.id FROM public.organisations o
                  WHERE o.tenant_id = v_tenant AND o.legal_name_en = p_company AND o.deleted_at IS NULL
                  ORDER BY o.created_at, o.id LIMIT 1)
    RETURNING id INTO v_org;
  END IF;
  IF v_org IS NULL THEN
    INSERT INTO public.organisations (tenant_id, legal_name_en, party_types, tenant_owned)
    VALUES (v_tenant, p_company, ARRAY[p_party_type], true)
    RETURNING id INTO v_org;
  END IF;

  INSERT INTO public.users (tenant_id, display_name) VALUES (v_tenant, p_display_name)
  RETURNING id INTO v_user;
  INSERT INTO public.memberships (tenant_id, user_id, organisation_id)
  VALUES (v_tenant, v_user, v_org)
  RETURNING id INTO v_membership;
  INSERT INTO public.organisation_member_roles (tenant_id, membership_id, role_key)
  VALUES (v_tenant, v_membership, 'tenant_admin'),
         (v_tenant, v_membership, 'organisation_admin');

  RETURN QUERY SELECT v_tenant, v_user, v_org, true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "install_first_admin"(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_provisioning_definer";--> statement-breakpoint
GRANT INSERT ON "tenants" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT SELECT, INSERT ON "users", "organisations", "memberships", "organisation_member_roles" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT UPDATE ("tenant_owned", "updated_at", "version") ON "organisations" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_tenant_state"(), "installation_tenant_id"() TO "pm_provisioning_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "install_first_admin"(text, text, text) TO "pm_migrator";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_provisioning_definer";--> statement-breakpoint
ALTER FUNCTION "install_first_admin"(text, text, text) OWNER TO "pm_provisioning_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_provisioning_definer";
