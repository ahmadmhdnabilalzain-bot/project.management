-- Set-up of an installation after its first administrator (P-INSTALL).
--
-- 1. The command that fills the lists runs as the schema owner, which alone may write the system
--    rows of the staff-document catalogue. Writing them raises an event, so the owner needs a
--    policy to put it in the outbox, for the tenant it has bound.
-- 2. The operator can correct a mistyped company name before anybody has signed in, which includes
--    the name of the tenant.
-- 3. The first-administrator function checks the kind of a company it takes over, and refuses
--    plainly when the only administrator was removed.
--
-- Rollback: DROP POLICY "operator_insert" ON "outbox_event"; DROP POLICY "operator_rename" ON
-- "tenants"; put "install_first_admin" back as 0064 made it. No data is changed.
ALTER TABLE "outbox_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_insert" ON "outbox_event" AS PERMISSIVE FOR INSERT TO "pm_migrator" WITH CHECK ("outbox_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "operator_rename" ON "tenants" AS PERMISSIVE FOR UPDATE TO "pm_migrator" USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "install_first_admin"(p_company text, p_party_type text, p_display_name text)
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
  v_types text[];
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

  -- An administrator role nobody can use: this command does not bring back a removed person.
  IF EXISTS (SELECT 1 FROM public.organisation_member_roles r
              WHERE r.tenant_id = v_tenant AND r.role_key = 'tenant_admin')
     AND NOT EXISTS (
    SELECT 1 FROM public.organisation_member_roles r
      JOIN public.memberships m ON m.tenant_id = r.tenant_id AND m.id = r.membership_id
      JOIN public.users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
     WHERE r.tenant_id = v_tenant AND r.role_key = 'tenant_admin'
       AND m.status = 'active' AND m.deleted_at IS NULL AND u.deleted_at IS NULL)
  THEN
    RAISE EXCEPTION 'the only administrator was removed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'provisioning_admin_removed';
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
  -- A company that is already there becomes the host only as the kind it was recorded as.
  SELECT o.party_types INTO v_types
    FROM public.organisations o
   WHERE o.tenant_id = v_tenant AND o.deleted_at IS NULL
     AND (o.id = v_org OR v_org IS NULL AND o.legal_name_en = p_company)
   ORDER BY o.created_at, o.id LIMIT 1;
  IF v_types IS NOT NULL AND NOT p_party_type = ANY (v_types) THEN
    RAISE EXCEPTION 'the company is recorded as another kind'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'provisioning_company_type';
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
