-- Removed and suspended parties (stacked on P-GRTW). Two changes:
--
-- 1. The work-item definer functions of 0011 checked contract membership only, so they now also need
--    an active calling organisation (or a marked system job), and for a contract item an appointment
--    that still takes part. Row security does not apply to them.
-- 2. When an organisation's last appointment on a project ends, its record grants are revoked in the
--    same transaction, so a party added again starts with none (docs/design/party-hand-over.md).
--    A record whose only originator leaves has no controller until the hand-over slice refuses that.
--
-- Rollback: recreate both work-item functions as 0011 has them; DROP TRIGGER participants_revoke_grants
-- ON participants; DROP FUNCTION pm_grants.revoke_grants_of_removed_party().

GRANT SELECT ("tenant_id", "project_id", "id", "organisation_id", "access_mode", "status", "deleted_at") ON "participants" TO "pm_workflow_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."grt_caller_may_write"() TO "pm_workflow_definer";--> statement-breakpoint

CREATE OR REPLACE FUNCTION "workflow_work_item_open"(
  p_instance_class text,
  p_instance_id uuid,
  p_step_id uuid,
  p_step_key text,
  p_record_type text,
  p_record_id uuid,
  p_contract_id uuid,
  p_owner_org_id uuid,
  p_owner_user_id uuid,
  p_due_at timestamptz
) RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_id uuid := gen_random_uuid();
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_open needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.grt_caller_may_write() THEN
    RAISE EXCEPTION 'workflow_work_item_open: the calling organisation is not active on the project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_instance_class NOT IN ('wsh', 'grt', 'con') THEN
    RAISE EXCEPTION 'unknown instance class %', p_instance_class USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (p_instance_class = 'con') <> (p_contract_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a contract id belongs to CON items and only to them' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_instance_class = 'con' THEN
    IF v_participant IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contract_party cp
        JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
       WHERE cp.tenant_id = v_tenant AND cp.contract_id = p_contract_id AND cp.participant_id = v_participant
         AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'the caller is not a party to the contract' USING ERRCODE = 'insufficient_privilege';
    END IF;
    INSERT INTO public.con_work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at, contract_id)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at, p_contract_id);
  ELSE
    INSERT INTO public.work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at);
  END IF;
  RETURN v_id;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "workflow_work_item_close"(p_step_id uuid, p_status text) RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_plain integer;
  v_con integer;
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_close needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.grt_caller_may_write() THEN
    RAISE EXCEPTION 'workflow_work_item_close: the calling organisation is not active on the project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'a work item closes as closed or cancelled, not %', p_status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.work_item
     SET status = p_status, closed_at = now(), row_version = row_version + 1
   WHERE tenant_id = v_tenant AND project_id = v_project AND step_id = p_step_id AND status = 'open';
  GET DIAGNOSTICS v_plain = ROW_COUNT;
  UPDATE public.con_work_item w
     SET status = p_status, closed_at = now(), row_version = w.row_version + 1
   WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
     AND EXISTS (
       SELECT 1 FROM public.contract_party cp
         JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
        WHERE cp.tenant_id = w.tenant_id AND cp.contract_id = w.contract_id AND cp.participant_id = v_participant
          AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
     );
  GET DIAGNOSTICS v_con = ROW_COUNT;
  RETURN v_plain + v_con;
END;
$$;--> statement-breakpoint

SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."revoke_grants_of_removed_party"() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant_before text := coalesce(current_setting('app.tenant_id', true), '');
	v_project_before text := coalesce(current_setting('app.project_id', true), '');
	v_record record;
BEGIN
	-- The grant policies read the tenant and project of the transaction. A participant is changed with
	-- the tenant alone, so both are taken from the row for the length of this function.
	PERFORM set_config('app.tenant_id', OLD.tenant_id::text, true),
		set_config('app.project_id', OLD.project_id::text, true);
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = OLD.tenant_id AND p.project_id = OLD.project_id
			AND p.organisation_id = OLD.organisation_id AND p.status <> 'removed' AND p.deleted_at IS NULL
	) THEN
		-- The locks of grant_record_access and revoke_record_access, in one order.
		FOR v_record IN
			SELECT g.record_type, g.record_id FROM public.record_party_grant g
			WHERE g.tenant_id = OLD.tenant_id AND g.project_id = OLD.project_id AND g.org_id = OLD.organisation_id
			ORDER BY g.record_type, g.record_id
		LOOP
			PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants:' || OLD.tenant_id::text || ':' || v_record.record_type || ':' || v_record.record_id::text, 0));
		END LOOP;
		DELETE FROM public.record_party_grant g
		WHERE g.tenant_id = OLD.tenant_id AND g.project_id = OLD.project_id AND g.org_id = OLD.organisation_id;
	END IF;
	PERFORM set_config('app.tenant_id', v_tenant_before, true),
		set_config('app.project_id', v_project_before, true);
	RETURN NULL;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."revoke_grants_of_removed_party"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."revoke_grants_of_removed_party"() TO "pm_migrator";--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
CREATE TRIGGER participants_revoke_grants
	AFTER DELETE OR UPDATE OF status, deleted_at, organisation_id ON public.participants
	FOR EACH ROW EXECUTE FUNCTION pm_grants.revoke_grants_of_removed_party();
