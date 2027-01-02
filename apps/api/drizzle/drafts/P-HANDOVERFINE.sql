-- P-HANDOVERFINE: a company that alone holds the amount of a fine can leave a project (L-061).
-- The amount moves to the company named as receiver when it is a developer or an active main
-- contractor with a login, and holds no consultant, PMC or cost consultant appointment on the
-- project: the bar of `amountParties` (domain/penalty-parties.ts). A host that is such a developer
-- receives it as well, whoever was named, so that it can still be passed on after a visit is taken
-- over. Where neither holds, it stays with the record of the company that left, no company is its
-- originator, and who was granted a copy keeps it.
--
-- Prerequisite: P-HANDOVER (the functions replaced here) and M12-4b (the amount's record type).
--
-- Rollback: run the CREATE FUNCTION bodies of hand_over_types(), may_receive(), claims_staying()
-- and hand_over_records() from P-HANDOVER again with CREATE OR REPLACE, then
-- DROP FUNCTION pm_grants.heirs(uuid, uuid, uuid). A hand-over already made stays.

SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."hand_over_types"() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT ARRAY['attendance_event', 'authority_penalty_amount', 'drawing_revision', 'meeting', 'meeting_action', 'meeting_minutes', 'meeting_series', 'minutes_item', 'payment_claim', 'rfi', 'rfi_answer', 'submittal', 'submittal_revision']::text[]
$$;--> statement-breakpoint
-- A payment claim goes only to a party of its contract; a fine's amount only to a developer or a
-- main contractor that may read it. Every other type may go to any receiver. Not a definer.
CREATE OR REPLACE FUNCTION "pm_grants"."may_receive"(p_record_type text, p_record_id uuid, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT CASE p_record_type
		WHEN 'payment_claim' THEN EXISTS (
			SELECT 1 FROM public.payment_claim c
			JOIN public.contract_party cp ON cp.tenant_id = c.tenant_id AND cp.contract_id = c.contract_id
			JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
			WHERE c.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND c.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND c.id = p_record_id AND p.organisation_id = p_org
				AND p.status <> 'removed' AND p.deleted_at IS NULL
		)
		WHEN 'authority_penalty_amount' THEN EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND p.organisation_id = p_org
				AND p.party_type IN ('developer', 'main_contractor')
				AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
		) AND NOT EXISTS (
			SELECT 1 FROM public.participants barred
			WHERE barred.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND barred.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND barred.organisation_id = p_org
				AND barred.party_type IN ('pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant')
				AND barred.status <> 'removed' AND barred.deleted_at IS NULL
		)
		ELSE true
	END
$$;--> statement-breakpoint
-- The preview words this count as payment claims, so it counts those only.
CREATE OR REPLACE FUNCTION "pm_grants"."claims_staying"(p_from_org_id uuid, p_to_org_id uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM pm_grants.require_host();
	RETURN (SELECT count(*) FROM
		pm_grants.held_alone(p_from_org_id) h
		WHERE h.record_type = 'payment_claim'
			AND NOT pm_grants.may_receive(h.record_type, h.record_id, p_to_org_id));
END;
$$;--> statement-breakpoint
-- Who becomes an originator of what the leaving company alone holds: the receiver where it may, and
-- for the amount of a fine also a host that is a developer and may. Not a definer.
CREATE FUNCTION "pm_grants"."heirs"(p_from_org_id uuid, p_to_org_id uuid, p_host_org_id uuid)
RETURNS TABLE(record_type text, record_id uuid, org_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT DISTINCT h.record_type, h.record_id, heir.org_id
	FROM pm_grants.held_alone(p_from_org_id) h
	CROSS JOIN LATERAL (VALUES
		(p_to_org_id),
		(CASE WHEN h.record_type = 'authority_penalty_amount' AND EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND p.organisation_id = p_host_org_id AND p.party_type = 'developer'
				AND p.status <> 'removed' AND p.deleted_at IS NULL
		) THEN p_host_org_id END)
	) AS heir(org_id)
	WHERE heir.org_id IS NOT NULL AND pm_grants.may_receive(h.record_type, h.record_id, heir.org_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."heirs"(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."hand_over_records"(p_from_org_id uuid, p_to_org_id uuid)
RETURNS TABLE(record_type text, records bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid;
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'hand_over_records needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	-- Alone on the project, as a removal: grants and revokes hold it shared. Taken before any check,
	-- so that each sees what was committed while this waited.
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants.project:' || coalesce(v_tenant::text, '') || ':' || coalesce(v_project::text, ''), 0));
	v_caller := pm_grants.require_host();
	IF p_from_org_id IS NULL OR p_to_org_id IS NULL THEN
		RAISE EXCEPTION 'hand_over_records: invalid argument' USING ERRCODE = 'GR002';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = p_from_org_id
			AND p.deleted_at IS NULL AND p.status <> 'removed'
			AND (p.is_host OR (p.status = 'active' AND p.access_mode = 'user'))
	) OR NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = p_from_org_id
			AND p.status = 'suspended' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'hand_over_records: the company is not suspended on the project, or is its host' USING ERRCODE = 'GR021';
	END IF;
	IF p_to_org_id = p_from_org_id OR NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = p_to_org_id
			AND (p.is_host OR p.party_type = 'main_contractor')
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'hand_over_records: the receiver is not the host or an active main contractor' USING ERRCODE = 'GR020';
	END IF;
	IF EXISTS (
		SELECT 1 FROM
		pm_grants.held_alone(p_from_org_id) h
		WHERE h.record_type <> ALL (pm_grants.hand_over_types())
	) THEN
		RAISE EXCEPTION 'hand_over_records: the company holds a record type that is not handed over' USING ERRCODE = 'GR022';
	END IF;
	-- Counted first: once the receiver is an originator nothing is held alone.
	RETURN QUERY SELECT h.record_type, count(*) FROM
		pm_grants.held_alone(p_from_org_id) h
		WHERE pm_grants.may_receive(h.record_type, h.record_id, p_to_org_id)
		GROUP BY h.record_type ORDER BY h.record_type;
	-- A receiver that already reads a record holds one row on it: it is replaced by the originator one.
	DELETE FROM public.record_party_grant g
	USING pm_grants.heirs(p_from_org_id, p_to_org_id, v_caller) h
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.org_id = h.org_id
		AND g.record_type = h.record_type AND g.record_id = h.record_id;
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	SELECT v_tenant, v_project, h.record_type, h.record_id, h.org_id, 'originator', v_caller
	FROM pm_grants.heirs(p_from_org_id, p_to_org_id, v_caller) h;
	-- Every grant of the company that leaves: a claim that may not move is then held by nobody.
	DELETE FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.org_id = p_from_org_id;
END;
$$;--> statement-breakpoint
RESET ROLE;
