-- P-INSTALL, structure import: which company answers for a work package. The runtime role keeps no
-- direct write on the table (M04-2a); it calls one function that checks the change (RULINGS §3).
CREATE POLICY "installation_definer_scope" ON "wbs_progress_config" AS PERMISSIVE FOR ALL TO "pm_provisioning_definer" USING ("wbs_progress_config"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wbs_progress_config"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("wbs_progress_config"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "wbs_progress_config"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "installation_definer_read" ON "progress_entry" AS PERMISSIVE FOR SELECT TO "pm_provisioning_definer" USING ("progress_entry"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_entry"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "wbs_progress_config" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "progress_entry" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A company sets the company; NULL drops the measurement of a package that was split. The tenant and
-- the project are the transaction's. Work with progress on it keeps what it has.
CREATE FUNCTION "installation_set_work_package_company"(p_node uuid, p_organisation uuid, p_actor uuid)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_leaf boolean;
  v_measured boolean;
BEGIN
  -- The set-up command acts for no company; a request of a company's session does.
  IF nullif(current_setting('app.party_org_id', true), '') IS NOT NULL THEN
    RAISE EXCEPTION 'a company session does not set up work packages'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'work_package_company_scope';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
      JOIN public.memberships m ON m.tenant_id = u.tenant_id AND m.user_id = u.id
      JOIN public.organisations o ON o.tenant_id = m.tenant_id AND o.id = m.organisation_id
      JOIN public.organisation_member_roles r ON r.tenant_id = m.tenant_id AND r.membership_id = m.id
     WHERE u.tenant_id = v_tenant AND u.id = p_actor AND u.deleted_at IS NULL
       AND u.identity_id IS NOT NULL AND m.status = 'active' AND m.deleted_at IS NULL
       AND o.tenant_owned AND r.role_key = 'tenant_admin')
  THEN
    RAISE EXCEPTION 'the actor is no administrator of the host'
      USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'work_package_actor';
  END IF;
  -- The lock a claim takes and holds to its commit: what is read below cannot change after it.
  PERFORM 1 FROM public.wbs_nodes n
    WHERE n.tenant_id = v_tenant AND n.project_id = v_project AND n.id = p_node
      AND n.deleted_at IS NULL
      FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no such work package in this project'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'work_package_unknown';
  END IF;
  v_leaf := NOT EXISTS (
    SELECT 1 FROM public.wbs_nodes n
     WHERE n.tenant_id = v_tenant AND n.project_id = v_project AND n.parent_id = p_node
       AND n.deleted_at IS NULL);
  v_measured := EXISTS (
    SELECT 1 FROM public.progress_entry e
     WHERE e.tenant_id = v_tenant AND e.project_id = v_project AND e.wbs_node_id = p_node);

  IF p_organisation IS NULL THEN
    IF v_leaf OR v_measured THEN
      RAISE EXCEPTION 'this work package is still measured'
        USING ERRCODE = 'restrict_violation', CONSTRAINT = 'work_package_still_measured';
    END IF;
    DELETE FROM public.wbs_progress_config c
     WHERE c.tenant_id = v_tenant AND c.project_id = v_project AND c.wbs_node_id = p_node;
    RETURN;
  END IF;

  IF NOT v_leaf THEN
    RAISE EXCEPTION 'only a work package with nothing under it has a company'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'work_package_not_leaf';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.participants p
     WHERE p.tenant_id = v_tenant AND p.project_id = v_project
       AND p.organisation_id = p_organisation AND p.party_class = 'contractor'
       AND p.status <> 'removed' AND p.deleted_at IS NULL)
  THEN
    RAISE EXCEPTION 'only a contractor on the project carries out work'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'work_package_not_contractor';
  END IF;
  IF v_measured AND NOT EXISTS (
    SELECT 1 FROM public.wbs_progress_config c
     WHERE c.tenant_id = v_tenant AND c.project_id = v_project AND c.wbs_node_id = p_node
       AND c.responsible_org_id = p_organisation)
  THEN
    RAISE EXCEPTION 'work with progress on it keeps its company'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'work_package_measured';
  END IF;

  INSERT INTO public.wbs_progress_config AS c
    (tenant_id, project_id, wbs_node_id, progress_method, responsible_org_id, created_by)
  VALUES (v_tenant, v_project, p_node, 'manual_percent', p_organisation, p_actor)
  ON CONFLICT (tenant_id, wbs_node_id) DO UPDATE SET responsible_org_id = excluded.responsible_org_id
   WHERE c.responsible_org_id IS DISTINCT FROM excluded.responsible_org_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_set_work_package_company"(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON "wbs_nodes", "participants", "progress_entry" TO "pm_provisioning_definer";--> statement-breakpoint
-- A row lock needs a write right on the table; the function writes no node.
GRANT UPDATE ("updated_at") ON "wbs_nodes" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "wbs_progress_config" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT UPDATE ("responsible_org_id") ON "wbs_progress_config" TO "pm_provisioning_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_set_work_package_company"(uuid, uuid, uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_provisioning_definer";--> statement-breakpoint
ALTER FUNCTION "installation_set_work_package_company"(uuid, uuid, uuid) OWNER TO "pm_provisioning_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_provisioning_definer";
