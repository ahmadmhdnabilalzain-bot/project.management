-- Removed and suspended parties (stacked on P-GRTW). Two changes:
--
-- 1. The work-item definer functions of 0011 checked contract membership only, so they now also need
--    an active calling organisation (or a marked system job), and for a contract item an active
--    appointment on that contract (a system job: active or suspended). The refusal of a party to the
--    contract is SQLSTATE WF001. Row security does not apply to them.
-- 2. When an appointment ends and the organisation has no other one that is active or suspended with a
--    login, its record grants on the project are revoked in the same transaction, so a party added again
--    starts with none (docs/design/party-hand-over.md). It is refused while the organisation is the only
--    such originator of a record: a record with no grant at all would be taken as new by
--    grant_record_access, and anyone could claim it.
--
-- ONE advisory lock per tenant and project keeps a grant and a removal apart: grant_record_access and
-- revoke_record_access hold it shared, the removal trigger holds it exclusive (RULINGS §20). There is no
-- lock per organisation. The same revocation runs once here for parties removed earlier; it aborts if
-- that would leave a record without an originator.
--
-- Rollback: recreate both work-item functions as 0011 has them; DROP TRIGGER
-- participants_revoke_grants_on_update and _on_delete ON participants; DROP FUNCTION
-- pm_grants.revoke_grants_of_removed_party(); recreate grant_record_access and revoke_record_access as
-- P-GRT has them; DROP POLICY workflow_definer_scope ON participants.

GRANT SELECT ("tenant_id", "project_id", "id", "organisation_id", "access_mode", "status", "deleted_at") ON "participants" TO "pm_workflow_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."grt_caller_may_write"() TO "pm_workflow_definer";--> statement-breakpoint
-- RULINGS §3: the work-item functions see the participants of the bound tenant and project only.
CREATE POLICY "workflow_definer_scope" ON "participants" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("participants"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "participants"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
-- The removal trigger matches the changed row by id, to see whether it still takes part.
GRANT SELECT ("id") ON "participants" TO "pm_grant_definer";--> statement-breakpoint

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
  v_system boolean := coalesce(current_setting('app.system_writer', true), '') = 'workflow_timer';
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
         AND (p.status = 'active' OR (v_system AND p.status = 'suspended')) AND p.access_mode = 'user' AND p.deleted_at IS NULL
    ) THEN
      -- A party to the contract whose appointment no longer counts: the tick reads it as NO_ACCESS.
      IF v_system OR EXISTS (
        SELECT 1 FROM public.contract_party cp
         WHERE cp.tenant_id = v_tenant AND cp.contract_id = p_contract_id AND cp.participant_id = v_participant
      ) THEN
        RAISE EXCEPTION 'no access to open the work item of step %', p_step_id USING ERRCODE = 'WF001';
      END IF;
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
  v_system boolean := coalesce(current_setting('app.system_writer', true), '') = 'workflow_timer';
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
          AND (p.status = 'active' OR (v_system AND p.status = 'suspended')) AND p.access_mode = 'user' AND p.deleted_at IS NULL
     );
  GET DIAGNOSTICS v_con = ROW_COUNT;
  -- Never leave a party's item open in silence. A stranger to the contract still learns nothing.
  IF EXISTS (
    SELECT 1 FROM public.con_work_item w
     WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
       AND (v_system OR EXISTS (
         SELECT 1 FROM public.contract_party cp
          WHERE cp.tenant_id = w.tenant_id AND cp.contract_id = w.contract_id AND cp.participant_id = v_participant
       ))
  ) THEN
    RAISE EXCEPTION 'no access to close the work item of step %', p_step_id USING ERRCODE = 'WF001';
  END IF;
  RETURN v_plain + v_con;
END;
$$;--> statement-breakpoint

SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."revoke_grants_of_removed_party"() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant_before text := coalesce(current_setting('app.tenant_id', true), '');
	v_project_before text := coalesce(current_setting('app.project_id', true), '');
	v_project record;
	v_leaving uuid[];
	v_gone uuid[];
BEGIN
	-- old_rows holds the rows as they were, so a move to another project or organisation counts for
	-- the place that was left. An appointment keeps an organisation's grants while it is active or
	-- suspended and has a login.
	FOR v_project IN
		SELECT DISTINCT o.tenant_id, o.project_id FROM old_rows o
		WHERE o.status <> 'removed' AND o.deleted_at IS NULL
		ORDER BY o.tenant_id, o.project_id
	LOOP
		-- The grant policies read the tenant and project of the transaction. A participant is changed
		-- with the tenant alone, so both are taken from the row for the length of this function.
		PERFORM set_config('app.tenant_id', v_project.tenant_id::text, true),
			set_config('app.project_id', v_project.project_id::text, true);
		-- Organisations that lost an appointment: its row was removed, deleted or moved.
		SELECT array_agg(DISTINCT o.organisation_id) INTO v_leaving FROM old_rows o
		WHERE o.tenant_id = v_project.tenant_id AND o.project_id = v_project.project_id
			AND o.status <> 'removed' AND o.deleted_at IS NULL
			AND NOT EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = o.tenant_id AND p.id = o.id AND p.project_id = o.project_id
					AND p.organisation_id = o.organisation_id AND p.status <> 'removed' AND p.deleted_at IS NULL
			);
		CONTINUE WHEN v_leaving IS NULL;
		-- A stricter level keeps its old snapshot after the lock and would miss what another
		-- transaction committed meanwhile.
		IF current_setting('transaction_isolation') <> 'read committed' THEN
			RAISE EXCEPTION 'removing a participant needs a read committed transaction' USING ERRCODE = 'GR013';
		END IF;
		-- One lock for the project, however many records: grant and revoke hold it shared. Taken before
		-- looking, so this sees what they and another removal committed.
		PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants.project:' || v_project.tenant_id::text || ':' || v_project.project_id::text, 0));
		SELECT array_agg(l.organisation_id) INTO v_gone FROM unnest(v_leaving) AS l(organisation_id)
		WHERE NOT EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = v_project.tenant_id AND p.project_id = v_project.project_id
				AND p.organisation_id = l.organisation_id
				AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
		);
		IF EXISTS (
			SELECT 1 FROM public.record_party_grant g
			WHERE g.tenant_id = v_project.tenant_id AND g.project_id = v_project.project_id
				AND g.org_id = ANY (v_gone) AND g.grant_role = 'originator'
				AND NOT EXISTS (
					SELECT 1 FROM public.record_party_grant other
					WHERE other.tenant_id = g.tenant_id AND other.project_id = g.project_id
						AND other.record_type = g.record_type AND other.record_id = g.record_id
						AND other.grant_role = 'originator'
						AND EXISTS (
							SELECT 1 FROM public.participants p
							WHERE p.tenant_id = other.tenant_id AND p.project_id = other.project_id
								AND p.organisation_id = other.org_id
								AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
						)
				)
		) THEN
			RAISE EXCEPTION 'the organisation is the only originator of a record: hand its records over first'
				USING ERRCODE = 'GR015';
		END IF;
		DELETE FROM public.record_party_grant g
		WHERE g.tenant_id = v_project.tenant_id AND g.project_id = v_project.project_id
			AND g.org_id = ANY (v_gone);
	END LOOP;
	PERFORM set_config('app.tenant_id', v_tenant_before, true),
		set_config('app.project_id', v_project_before, true);
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."grant_record_access"(p_record_type text, p_record_id uuid, p_org_id uuid, p_grant_role text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_table regclass;
	v_found boolean;
	v_controls boolean;
	v_any boolean;
	v_holds boolean;
	v_first_claim boolean;
	v_existing text;
	v_participates boolean;
	v_has_login boolean;
	v_inserted integer;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'grant_record_access needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'grant_record_access needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	IF p_record_type IS NULL OR p_record_type !~ '^[a-z][a-z0-9_]{0,62}$' OR p_record_id IS NULL
		OR p_org_id IS NULL OR p_grant_role IS NULL
		OR p_grant_role NOT IN ('originator', 'addressee', 'reviewer', 'copy') THEN
		RAISE EXCEPTION 'grant_record_access: invalid argument' USING ERRCODE = 'GR002';
	END IF;
	-- Grants share the project; only a removal takes it alone, and then this waits for it. This lock, not
	-- the record lock below, is what keeps a grant made during a removal from surviving it: the record
	-- lock covers one record, and the removal takes none. Taken before the participation check.
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));
	-- Checked before the record is looked up, so the refusal says nothing about the record.
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_record_access: the calling organisation has no active participation with a login' USING ERRCODE = 'GR014';
	END IF;
	v_table := pm_grants.grt_record_table(p_record_type);
	IF v_table IS NULL THEN
		RAISE EXCEPTION 'grant_record_access: record type % is not a declared GRT table', p_record_type USING ERRCODE = 'GR003';
	END IF;
	-- One writer at a time per record, so the "at least one originator" rule cannot be raced.
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants:' || v_tenant::text || ':' || p_record_type || ':' || p_record_id::text, 0));
	EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r WHERE r.tenant_id = $1 AND r.project_id = $2 AND r.id = $3)', v_table)
		INTO v_found USING v_tenant, v_project, p_record_id;
	SELECT
		coalesce(bool_or(g.org_id = v_caller AND g.grant_role = 'originator'), false),
		count(*) > 0,
		coalesce(bool_or(g.org_id = v_caller), false)
	INTO v_controls, v_any, v_holds
	FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id;
	-- The first originator claim: the record was inserted in this transaction and has no grant yet (a
	-- committed record always has one) and the caller makes itself the originator.
	v_first_claim := NOT v_any AND p_grant_role = 'originator' AND p_org_id = v_caller;
	-- One answer for a record that is missing and one the caller holds no grant on (ADR-0005: hidden
	-- is 404), so nobody can ask whether an id exists. One RAISE, so the two cannot drift apart.
	IF NOT v_found OR NOT (v_holds OR v_first_claim) THEN
		RAISE EXCEPTION 'grant_record_access: record not found' USING ERRCODE = 'GR004';
	END IF;
	IF NOT (v_controls OR v_first_claim) THEN
		RAISE EXCEPTION 'grant_record_access: the calling organisation does not control the record' USING ERRCODE = 'GR005';
	END IF;
	-- L-061: a record-only participation has no users, so nobody would read its grant. One organisation
	-- may take part in several ways on a project; one participation with a login is enough.
	SELECT count(*) > 0, coalesce(bool_or(p.access_mode = 'user'), false)
	INTO v_participates, v_has_login
	FROM public.participants p
	WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = p_org_id
		AND p.status IN ('invited', 'active') AND p.deleted_at IS NULL;
	IF NOT v_participates THEN
		RAISE EXCEPTION 'grant_record_access: the grantee is not a participant of the project' USING ERRCODE = 'GR006';
	END IF;
	IF NOT v_has_login THEN
		RAISE EXCEPTION 'grant_record_access: the grantee is record-only and has no login' USING ERRCODE = 'GR012',
			HINT = 'Grant the organisation that acts for it: the main contractor for its subcontractors and suppliers.';
	END IF;
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	VALUES (v_tenant, v_project, p_record_type, p_record_id, p_org_id, p_grant_role, v_caller)
	ON CONFLICT (tenant_id, project_id, record_type, record_id, org_id) DO NOTHING;
	GET DIAGNOSTICS v_inserted = ROW_COUNT;
	IF v_inserted = 1 THEN
		RETURN true;
	END IF;
	SELECT g.grant_role INTO v_existing FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id AND g.org_id = p_org_id;
	IF v_existing IS DISTINCT FROM p_grant_role THEN
		RAISE EXCEPTION 'grant_record_access: the grantee already holds the role %', v_existing USING ERRCODE = 'GR007';
	END IF;
	RETURN false;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."revoke_record_access"(p_record_type text, p_record_id uuid, p_org_id uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_controls boolean;
	v_holds boolean;
	v_target_role text;
	v_deleted integer;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'revoke_record_access needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'revoke_record_access needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	IF p_record_type IS NULL OR p_record_type !~ '^[a-z][a-z0-9_]{0,62}$' OR p_record_id IS NULL OR p_org_id IS NULL THEN
		RAISE EXCEPTION 'revoke_record_access: invalid argument' USING ERRCODE = 'GR002';
	END IF;
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));
	-- Checked before the record is looked up, so the refusal says nothing about the record.
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'revoke_record_access: the calling organisation has no active participation with a login' USING ERRCODE = 'GR014';
	END IF;
	IF pm_grants.grt_record_table(p_record_type) IS NULL THEN
		RAISE EXCEPTION 'revoke_record_access: record type % is not a declared GRT table', p_record_type USING ERRCODE = 'GR003';
	END IF;
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants:' || v_tenant::text || ':' || p_record_type || ':' || p_record_id::text, 0));
	SELECT
		coalesce(bool_or(g.org_id = v_caller AND g.grant_role = 'originator'), false),
		max(g.grant_role) FILTER (WHERE g.org_id = p_org_id),
		coalesce(bool_or(g.org_id = v_caller), false)
	INTO v_controls, v_target_role, v_holds
	FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id;
	-- As in grant_record_access: without a grant the record is not found, whether it exists or not.
	IF NOT v_holds THEN
		RAISE EXCEPTION 'revoke_record_access: record not found' USING ERRCODE = 'GR004';
	END IF;
	IF NOT v_controls THEN
		RAISE EXCEPTION 'revoke_record_access: the calling organisation does not control the record' USING ERRCODE = 'GR005';
	END IF;
	-- As in the removal trigger: an originator that cannot act would leave the record orphaned.
	IF v_target_role = 'originator' AND NOT EXISTS (
		SELECT 1 FROM public.record_party_grant other
		WHERE other.tenant_id = v_tenant AND other.project_id = v_project
			AND other.record_type = p_record_type AND other.record_id = p_record_id
			AND other.org_id <> p_org_id AND other.grant_role = 'originator'
			AND EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = other.org_id
					AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
			)
	) THEN
		RAISE EXCEPTION 'revoke_record_access: the last originator cannot be removed' USING ERRCODE = 'GR008';
	END IF;
	DELETE FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id AND g.org_id = p_org_id;
	GET DIAGNOSTICS v_deleted = ROW_COUNT;
	RETURN v_deleted = 1;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."revoke_grants_of_removed_party"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."revoke_grants_of_removed_party"() TO "pm_migrator";--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
-- Parties removed before this migration. FORCE is lifted so that the owner sees every row, as in 0023.
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "record_party_grant" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.record_party_grant g
		WHERE g.grant_role = 'originator' AND (
			-- Organisations with nothing that keeps grants, and either nothing live or a removal.
			NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
				AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL)
			AND (NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
					AND p.status <> 'removed' AND p.deleted_at IS NULL)
				OR EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
					AND (p.status = 'removed' OR p.deleted_at IS NOT NULL)))
		)
		AND NOT EXISTS (
			SELECT 1 FROM public.record_party_grant other
			WHERE other.tenant_id = g.tenant_id AND other.project_id = g.project_id
				AND other.record_type = g.record_type AND other.record_id = g.record_id
				AND other.grant_role = 'originator' AND EXISTS (
					SELECT 1 FROM public.participants p WHERE p.tenant_id = other.tenant_id AND p.project_id = other.project_id AND p.organisation_id = other.org_id
						AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL)
		)
	) THEN
		RAISE EXCEPTION 'P-GRTX: a removed party is the only originator of a record: hand its records over before upgrading';
	END IF;
	DELETE FROM public.record_party_grant g WHERE (
			-- Organisations with nothing that keeps grants, and either nothing live or a removal.
			NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
				AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL)
			AND (NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
					AND p.status <> 'removed' AND p.deleted_at IS NULL)
				OR EXISTS (SELECT 1 FROM public.participants p WHERE p.tenant_id = g.tenant_id AND p.project_id = g.project_id AND p.organisation_id = g.org_id
					AND (p.status = 'removed' OR p.deleted_at IS NOT NULL)))
		);
END;
$$;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER participants_revoke_grants_on_update
	AFTER UPDATE ON public.participants REFERENCING OLD TABLE AS old_rows
	FOR EACH STATEMENT EXECUTE FUNCTION pm_grants.revoke_grants_of_removed_party();--> statement-breakpoint
CREATE TRIGGER participants_revoke_grants_on_delete
	AFTER DELETE ON public.participants REFERENCING OLD TABLE AS old_rows
	FOR EACH STATEMENT EXECUTE FUNCTION pm_grants.revoke_grants_of_removed_party();
