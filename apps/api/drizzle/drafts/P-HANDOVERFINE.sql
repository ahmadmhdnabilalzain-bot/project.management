-- P-HANDOVERFINE: a company that alone holds the amount of a fine can leave a project (L-061).
-- The amount moves to the project's host, and only where that host is a developer or a main
-- contractor and holds no consultant, PMC or cost consultant appointment on the project, the bar of
-- `amountParties` (domain/penalty-parties.ts): those never read it. To any other receiver it does not move. It stays with the
-- record of the company that left, no company is its originator, and who was granted a copy keeps it.
--
-- Prerequisite: P-HANDOVER (the three functions replaced here) and M12-4b (the amount's record type).
--
-- Rollback: run the CREATE FUNCTION bodies of hand_over_types(), may_receive() and claims_staying()
-- from P-HANDOVER again with CREATE OR REPLACE. A hand-over already made stays.

SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."hand_over_types"() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT ARRAY['attendance_event', 'authority_penalty_amount', 'drawing_revision', 'meeting', 'meeting_action', 'meeting_minutes', 'meeting_series', 'minutes_item', 'payment_claim', 'rfi', 'rfi_answer', 'submittal', 'submittal_revision']::text[]
$$;--> statement-breakpoint
-- A payment claim goes only to a party of its contract; a fine's amount only to the project's host,
-- as developer or main contractor. Every other type may go to any receiver. Not a definer.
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
				AND p.organisation_id = p_org AND p.is_host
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
RESET ROLE;
