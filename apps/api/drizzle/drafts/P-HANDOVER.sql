-- P-HANDOVER: hand over the records a company alone is responsible for, so that it can leave a project
-- (docs/design/party-hand-over.md). Two definers for the host organisation only:
--
--   pm_grants.records_held_alone(org)    what the company alone holds, per record type, as counts.
--   pm_grants.claims_staying(from, to)   how many payment claims `to` could not be given.
--   pm_grants.hand_over_records(from, to) makes `to` the originator of each of those and drops every
--                                         grant of `from` on the project. Same counts.
--
-- The drawings, submittals and requests for information of `from` also get `to` in `owner_org_id`, so
-- that every rule that asks "is this mine?" answers for the receiver. A request that was put to `to`
-- keeps its asker (a company asks no request of itself), and a payment claim keeps its claimant,
-- whose amount is keyed to it. Who wrote what stays in created_by, the review steps and the audit log.
-- Only this definer may change an owner: it may update that one column, and the guard of each table
-- is not run for it. A migration that recreates one of those triggers keeps its WHEN clause.
--
-- A function call after FROM starts its own line: scripts/tests/test_db_roles.py reads the word there
-- as a role name.
--
-- "Alone" is the test of the removal trigger (0035): no other originator that takes part as active or
-- suspended with a login. The receiver is the host or a main contractor, active and with a login. The
-- company that hands over is suspended first: it takes part, with no active appointment with a login.
-- The hand-over takes the project's grant lock EXCLUSIVE, as a removal does (RULINGS §20), so no
-- grant is given or taken back while it runs.
--
-- A payment claim moves only to a company that is a party of its contract. To any other receiver it
-- does not move: it stays with the record of the company that left, and no company is its originator.
--
-- Attendance events (RULINGS §27, §30): the guard of 0063 still decides each new grant, so a developer
-- or consultant cannot receive them (GR018). A receiver gets the events; the names stay in the roster,
-- private to the company that holds the workers.
--
-- The draft also replaces public.grt_caller_may_write() (0025) so that the removal can close a step of
-- a suspended company; rollback restores the 0025 body.
--
-- Errors: GR019 the caller is not the active host of the project; GR020 the receiving company may not
-- receive records; GR021 the company cannot hand over (it is the host, or it is not suspended);
-- GR022 it holds a record type that is not on the list of types a hand-over moves.
--
-- Rollback: DROP FUNCTION pm_grants.hand_over_records(uuid, uuid), records_held_alone(uuid),
-- hand_over_types(), claims_staying(uuid, uuid), may_receive(text, uuid, uuid), held_alone(uuid), require_host(), public.workflow_standing_of(uuid); REVOKE SELECT (is_host) ON participants FROM pm_grant_definer;
-- DROP POLICY hand_over_select ON contract_party; REVOKE SELECT (tenant_id, project_id, contract_id,
-- participant_id) ON contract_party, SELECT (contract_id) ON payment_claim FROM pm_grant_definer;
-- REVOKE SELECT (contract_id) ON payment_claim FROM pm_timer.
-- The owner: recreate drawings_guard, drawing_revisions_guard, submittals_ref_write_once,
-- submittal_revisions_evidence and rfis_course without WHEN; DROP POLICY hand_over_select ON drawings
-- and hand_over_update on the five tables; REVOKE UPDATE (owner_org_id) on them from
-- pm_grant_definer; ALTER TABLE ... ALTER CONSTRAINT ... NOT DEFERRABLE for the three keys below.
-- A hand-over already made stays: it is ordinary grant rows and owners. The audit log keeps hashes only, so it
-- proves a hand-over and its counts to whoever holds them and does not list the records; restore
-- the pre-migration backup to undo one.
-- The meeting policies are put back with ALTER POLICY to `owner_org_id` = the acting company, as
-- 0041 and 0102 have them; a series handed over meanwhile is then run by nobody.
-- submittal_file_follows_its_revision() is put back by re-running its body from 0058.

GRANT SELECT ("is_host") ON "participants" TO "pm_grant_definer";--> statement-breakpoint
-- The reminder of a late claim finds the employer through the contract once the claimant has left.
GRANT SELECT ("contract_id") ON "payment_claim" TO "pm_timer";--> statement-breakpoint
-- The owner moves with the records. A key that holds the owner of a parent and its child is checked at
-- the end of the function, when both have moved.
ALTER TABLE "drawing_revisions" ALTER CONSTRAINT "drawing_revisions_drawing_fk" DEFERRABLE INITIALLY IMMEDIATE;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ALTER CONSTRAINT "drawing_revisions_source_submittal_fk" DEFERRABLE INITIALLY IMMEDIATE;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ALTER CONSTRAINT "submittal_revisions_owner_submittal_fk" DEFERRABLE INITIALLY IMMEDIATE;--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id"), UPDATE ("owner_org_id") ON "drawings" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_update" ON "drawings" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("drawings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id"), UPDATE ("owner_org_id") ON "drawing_revisions" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_update" ON "drawing_revisions" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id"), UPDATE ("owner_org_id") ON "submittals" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_update" ON "submittals" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id"), UPDATE ("owner_org_id") ON "submittal_revisions" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_update" ON "submittal_revisions" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id", "addressed_org_id"), UPDATE ("owner_org_id") ON "rfis" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_update" ON "rfis" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("rfis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "rfis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "hand_over_select" ON "drawings" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("drawings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE OR REPLACE TRIGGER "drawings_guard" BEFORE INSERT OR UPDATE ON "public"."drawings"
	FOR EACH ROW WHEN (current_user <> 'pm_grant_definer') EXECUTE FUNCTION "public"."drawings_guard"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "drawing_revisions_guard" BEFORE INSERT OR UPDATE OR DELETE ON "public"."drawing_revisions"
	FOR EACH ROW WHEN (current_user <> 'pm_grant_definer') EXECUTE FUNCTION "public"."drawing_revisions_guard"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "submittals_ref_write_once" BEFORE UPDATE ON "public"."submittals"
	FOR EACH ROW WHEN (current_user <> 'pm_grant_definer') EXECUTE FUNCTION "public"."submittal_ref_is_write_once"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "submittal_revisions_evidence" BEFORE UPDATE ON "public"."submittal_revisions"
	FOR EACH ROW WHEN (current_user <> 'pm_grant_definer') EXECUTE FUNCTION "public"."submittal_revision_is_evidence"();--> statement-breakpoint
CREATE OR REPLACE TRIGGER "rfis_course" BEFORE INSERT OR UPDATE ON "public"."rfis"
	FOR EACH ROW WHEN (current_user <> 'pm_grant_definer') EXECUTE FUNCTION "public"."rfi_keeps_its_course"();--> statement-breakpoint
-- Which companies are parties of a claim's contract: a claim goes to no other.
GRANT SELECT ("contract_id") ON "payment_claim" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "contract_id", "participant_id") ON "contract_party" TO "pm_grant_definer";--> statement-breakpoint
CREATE POLICY "hand_over_select" ON "contract_party" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
-- The calling company, when it is the active host of the transaction's project. Not a definer.
CREATE FUNCTION "pm_grants"."require_host"() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'a hand-over needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.is_host AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'only the host organisation of the project hands records over' USING ERRCODE = 'GR019';
	END IF;
	RETURN v_caller;
END;
$$;--> statement-breakpoint
-- The records whose only originator that can act is `p_org`. Not a definer.
CREATE FUNCTION "pm_grants"."held_alone"(p_org uuid) RETURNS TABLE(record_type text, record_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT g.record_type, g.record_id FROM public.record_party_grant g
	WHERE g.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
		AND g.project_id = nullif(current_setting('app.project_id', true), '')::uuid
		AND g.org_id = p_org AND g.grant_role = 'originator'
		AND NOT EXISTS (
			SELECT 1 FROM public.record_party_grant other
			WHERE other.tenant_id = g.tenant_id AND other.project_id = g.project_id
				AND other.record_type = g.record_type AND other.record_id = g.record_id
				AND other.org_id <> p_org AND other.grant_role = 'originator'
				AND EXISTS (
					SELECT 1 FROM public.participants p
					WHERE p.tenant_id = other.tenant_id AND p.project_id = other.project_id
						AND p.organisation_id = other.org_id
						AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
				)
		)
$$;--> statement-breakpoint
-- The record types a hand-over may move. Every type that uses grants is classified here or in
-- test/grants/hand-over-types.integration.test.ts, which fails on a new one. A type the client side
-- or a consultant must not see (subcontractor money) gets a guard of its own on record_party_grant,
-- as attendance has (0063), before it is listed. A payment claim is listed because every party of
-- its contract reads it already, and its amount is in a table of its own that only the company that
-- wrote it reads (prv_owner_org on payment_claim_amount): no grant reaches it.
CREATE FUNCTION "pm_grants"."hand_over_types"() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT ARRAY['attendance_event', 'drawing_revision', 'meeting', 'meeting_action', 'meeting_minutes', 'meeting_series', 'minutes_item', 'payment_claim', 'rfi', 'rfi_answer', 'submittal', 'submittal_revision']::text[]
$$;--> statement-breakpoint
-- Whether a hand-over may give this record to `p_org`. Every type but a payment claim may; a claim
-- is tied to a contract and goes only to a party of it. Not a definer.
CREATE FUNCTION "pm_grants"."may_receive"(p_record_type text, p_record_id uuid, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT p_record_type <> 'payment_claim' OR EXISTS (
		SELECT 1 FROM public.payment_claim c
		JOIN public.contract_party cp ON cp.tenant_id = c.tenant_id AND cp.contract_id = c.contract_id
		JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
		WHERE c.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
			AND c.project_id = nullif(current_setting('app.project_id', true), '')::uuid
			AND c.id = p_record_id AND p.organisation_id = p_org
			AND p.status <> 'removed' AND p.deleted_at IS NULL
	)
$$;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."claims_staying"(p_from_org_id uuid, p_to_org_id uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM pm_grants.require_host();
	RETURN (SELECT count(*) FROM
		pm_grants.held_alone(p_from_org_id) h
		WHERE NOT pm_grants.may_receive(h.record_type, h.record_id, p_to_org_id));
END;
$$;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."records_held_alone"(p_org_id uuid)
RETURNS TABLE(record_type text, records bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM pm_grants.require_host();
	RETURN QUERY SELECT h.record_type, count(*) FROM
		pm_grants.held_alone(p_org_id) h
		GROUP BY h.record_type ORDER BY h.record_type;
END;
$$;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."hand_over_records"(p_from_org_id uuid, p_to_org_id uuid)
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
	USING pm_grants.held_alone(p_from_org_id) h
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.org_id = p_to_org_id
		AND g.record_type = h.record_type AND g.record_id = h.record_id
		AND pm_grants.may_receive(h.record_type, h.record_id, p_to_org_id);
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	SELECT v_tenant, v_project, h.record_type, h.record_id, p_to_org_id, 'originator', v_caller
	FROM
		pm_grants.held_alone(p_from_org_id) h
	WHERE pm_grants.may_receive(h.record_type, h.record_id, p_to_org_id);
	-- Every grant of the company that leaves: a claim that may not move is then held by nobody.
	DELETE FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.org_id = p_from_org_id;
	SET CONSTRAINTS public.drawing_revisions_drawing_fk, public.drawing_revisions_source_submittal_fk,
		public.submittal_revisions_owner_submittal_fk DEFERRED;
	UPDATE public.drawings SET owner_org_id = p_to_org_id
	WHERE tenant_id = v_tenant AND project_id = v_project AND owner_org_id = p_from_org_id;
	UPDATE public.drawing_revisions SET owner_org_id = p_to_org_id
	WHERE tenant_id = v_tenant AND project_id = v_project AND owner_org_id = p_from_org_id;
	UPDATE public.submittals SET owner_org_id = p_to_org_id
	WHERE tenant_id = v_tenant AND project_id = v_project AND owner_org_id = p_from_org_id;
	UPDATE public.submittal_revisions SET owner_org_id = p_to_org_id
	WHERE tenant_id = v_tenant AND project_id = v_project AND owner_org_id = p_from_org_id;
	UPDATE public.rfis SET owner_org_id = p_to_org_id
	WHERE tenant_id = v_tenant AND project_id = v_project AND owner_org_id = p_from_org_id
		AND addressed_org_id <> p_to_org_id;
	SET CONSTRAINTS public.drawing_revisions_drawing_fk, public.drawing_revisions_source_submittal_fk,
		public.submittal_revisions_owner_submittal_fk IMMEDIATE;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."require_host"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."held_alone"(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."hand_over_types"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."records_held_alone"(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."may_receive"(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."claims_staying"(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."hand_over_records"(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."records_held_alone"(uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."claims_staying"(uuid, uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."hand_over_records"(uuid, uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
RESET ROLE;--> statement-breakpoint

-- Meetings (RULINGS section 21): whoever holds the originator grant runs a series and its meetings,
-- not the company that made them, which `owner_org_id` still names. The chair policies of 0041
-- tested `owner_org_id`, so a handed-over series could be run by nobody. A new series is still its
-- maker's: its grant is written right after it.
ALTER TABLE "meeting_series" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meetings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agenda_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_attendees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_series_invitees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_agenda_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "meeting_series_chair_updater" ON "meeting_series" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series"."tenant_id" and g.record_type = 'meeting_series' and g.record_id = "meeting_series"."id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meetings_chair_inserter" ON "meetings" TO pm_app WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meetings"."tenant_id" and g.record_type = 'meeting_series' and g.record_id = "meetings"."series_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meetings_chair_updater" ON "meetings" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meetings"."tenant_id" and g.record_type = 'meeting' and g.record_id = "meetings"."id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "agenda_items_chair_inserter" ON "agenda_items" TO pm_app WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "agenda_items"."tenant_id" and g.record_type = "agenda_items"."record_type" and g.record_id = "agenda_items"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "agenda_items_chair_updater" ON "agenda_items" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "agenda_items"."tenant_id" and g.record_type = "agenda_items"."record_type" and g.record_id = "agenda_items"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "agenda_items_chair_remover" ON "agenda_items" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "agenda_items"."tenant_id" and g.record_type = "agenda_items"."record_type" and g.record_id = "agenda_items"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_attendees_chair_inserter" ON "meeting_attendees" TO pm_app WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_attendees"."tenant_id" and g.record_type = "meeting_attendees"."record_type" and g.record_id = "meeting_attendees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_attendees_chair_updater" ON "meeting_attendees" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_attendees"."tenant_id" and g.record_type = "meeting_attendees"."record_type" and g.record_id = "meeting_attendees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_attendees_chair_remover" ON "meeting_attendees" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_attendees"."tenant_id" and g.record_type = "meeting_attendees"."record_type" and g.record_id = "meeting_attendees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_series_invitees_chair_inserter" ON "meeting_series_invitees" TO pm_app WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series_invitees"."tenant_id" and g.record_type = "meeting_series_invitees"."record_type" and g.record_id = "meeting_series_invitees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_series_invitees_chair_updater" ON "meeting_series_invitees" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series_invitees"."tenant_id" and g.record_type = "meeting_series_invitees"."record_type" and g.record_id = "meeting_series_invitees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_series_invitees_chair_remover" ON "meeting_series_invitees" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_series_invitees"."tenant_id" and g.record_type = "meeting_series_invitees"."record_type" and g.record_id = "meeting_series_invitees"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "prv_owner_org" ON "meeting_agenda_drafts" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_agenda_drafts"."tenant_id" and g.record_type = 'meeting' and g.record_id = "meeting_agenda_drafts"."meeting_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator')) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_agenda_drafts"."tenant_id" and g.record_type = 'meeting' and g.record_id = "meeting_agenda_drafts"."meeting_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
-- Minutes and actions (0102), by the same rule: the draft goes with the meeting, an issued record
-- with the originator grant on it. A new row is still the acting company's own.
ALTER TABLE "meeting_minute_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_minutes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_minute_attendees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_minute_no_copies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_minute_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meeting_action_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER POLICY "meeting_action_events_party_inserter" ON "meeting_action_events" TO pm_app WITH CHECK ("meeting_action_events"."by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from meeting_actions a where a.tenant_id = "meeting_action_events"."tenant_id" and a.id = "meeting_action_events"."action_id" and nullif(current_setting('app.party_org_id', true), '')::uuid = any(array[a.assignee_org_id, a.check_org_id] || array(select g.org_id from record_party_grant g where g.tenant_id = "meeting_action_events"."tenant_id" and g.record_type = 'meeting_action' and g.record_id = "meeting_action_events"."action_id" and g.grant_role = 'originator'))));--> statement-breakpoint
ALTER POLICY "meeting_actions_party_updater" ON "meeting_actions" TO pm_app USING (nullif(current_setting('app.party_org_id', true), '')::uuid = any(array["meeting_actions"."assignee_org_id", "meeting_actions"."check_org_id"] || array(select g.org_id from record_party_grant g where g.tenant_id = "meeting_actions"."tenant_id" and g.record_type = 'meeting_action' and g.record_id = "meeting_actions"."id" and g.grant_role = 'originator')));--> statement-breakpoint
ALTER POLICY "meeting_minute_attendees_chair_updater" ON "meeting_minute_attendees" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_attendees"."tenant_id" and g.record_type = 'meeting_minutes' and g.record_id = "meeting_minute_attendees"."minutes_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "prv_owner_org" ON "meeting_minute_drafts" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_drafts"."tenant_id" and g.record_type = 'meeting' and g.record_id = "meeting_minute_drafts"."meeting_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator')) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_drafts"."tenant_id" and g.record_type = 'meeting' and g.record_id = "meeting_minute_drafts"."meeting_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_minute_items_chair_updater" ON "meeting_minute_items" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_items"."tenant_id" and g.record_type = 'minutes_item' and g.record_id = "meeting_minute_items"."id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_minute_no_copies_chair_updater" ON "meeting_minute_no_copies" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_no_copies"."tenant_id" and g.record_type = 'meeting_minutes' and g.record_id = "meeting_minute_no_copies"."minutes_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_minute_no_copies_chair_reader" ON "meeting_minute_no_copies" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minute_no_copies"."tenant_id" and g.record_type = 'meeting_minutes' and g.record_id = "meeting_minute_no_copies"."minutes_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
ALTER POLICY "meeting_minutes_chair_updater" ON "meeting_minutes" TO pm_app USING (exists (select 1 from record_party_grant g where g.tenant_id = "meeting_minutes"."tenant_id" and g.record_type = 'meeting_minutes' and g.record_id = "meeting_minutes"."id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and g.grant_role = 'originator'));--> statement-breakpoint
-- A company with an open step is not removed (spec 01, "Open steps must be reassigned first"). The
-- work items of a step are private to the company that holds them, so the host asks for a count.
GRANT SELECT ("is_host") ON "participants" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("submitter_organisation_id", "facts_public") ON "workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("submitter_organisation_id", "facts_public") ON "grt_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("submitter_organisation_id", "facts_public") ON "con_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
CREATE FUNCTION "public"."workflow_standing_of"(p_org_id uuid)
RETURNS TABLE(open_steps integer, named_later integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL OR NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.is_host AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'only the host organisation of the project counts open steps' USING ERRCODE = 'GR019';
	END IF;
	SELECT count(DISTINCT open.step_id)::integer INTO open_steps FROM (
		SELECT w.step_id FROM public.work_item w
		WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.owner_org_id = p_org_id AND w.status = 'open'
		UNION ALL
		SELECT c.step_id FROM public.con_work_item c
		WHERE c.tenant_id = v_tenant AND c.project_id = v_project AND c.owner_org_id = p_org_id AND c.status = 'open'
	) AS open;
	-- Open approvals another company sent that name this one for a step it has not been given yet.
	SELECT count(DISTINCT named.record_id)::integer INTO named_later FROM (
		SELECT i.id, i.record_id, i.submitter_organisation_id, i.facts_public FROM public.workflow_instance i
		WHERE i.tenant_id = v_tenant AND i.project_id = v_project AND i.status = 'open'
		UNION ALL
		SELECT i.id, i.record_id, i.submitter_organisation_id, i.facts_public FROM public.grt_workflow_instance i
		WHERE i.tenant_id = v_tenant AND i.project_id = v_project AND i.status = 'open'
		UNION ALL
		SELECT i.id, i.record_id, i.submitter_organisation_id, i.facts_public FROM public.con_workflow_instance i
		WHERE i.tenant_id = v_tenant AND i.project_id = v_project AND i.status = 'open'
	) AS named
	WHERE named.submitter_organisation_id <> p_org_id
		AND EXISTS (
			SELECT 1
			FROM jsonb_each_text(named.facts_public) AS fact
			WHERE fact.value = p_org_id::text
		)
		AND NOT EXISTS (
			SELECT 1
			FROM public.work_item w
			WHERE w.tenant_id = v_tenant AND w.instance_id = named.id AND w.owner_org_id = p_org_id
		)
		AND NOT EXISTS (
			SELECT 1
			FROM public.con_work_item c
			WHERE c.tenant_id = v_tenant AND c.instance_id = named.id AND c.owner_org_id = p_org_id
		);
	RETURN NEXT;
END;
$$;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "public"."workflow_standing_of"(uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
SET LOCAL ROLE pm_workflow_definer;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."workflow_standing_of"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."workflow_standing_of"(uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
-- The removal of a company returns what it left in its own internal check to draft. A company that
-- was suspended earlier writes no shared record, so the removal names itself; the name is honoured
-- only while the company in scope takes part as suspended. Otherwise the function is that of 0025.
CREATE OR REPLACE FUNCTION "public"."grt_caller_may_write"() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT coalesce(nullif(current_setting('app.system_writer', true), '') = 'workflow_timer', false)
		OR EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
				AND p.project_id = nullif(current_setting('app.project_id', true), '')::uuid
				AND p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid
				AND p.access_mode = 'user' AND p.deleted_at IS NULL
				AND (p.status = 'active'
					OR (p.status = 'suspended'
						AND coalesce(current_setting('app.system_writer', true), '') = 'participant_removal'))
		)
$$;--> statement-breakpoint

-- The trigger of 0058, changed in one condition: the uploader is asked for when a file is named.
CREATE OR REPLACE FUNCTION "submittal_file_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_row public.submittal_files;
	v_state text;
	v_owner uuid;
BEGIN
	IF TG_OP = 'DELETE' THEN
		v_row := OLD;
	ELSE
		v_row := NEW;
	END IF;
	SELECT r.state, r.owner_org_id INTO v_state, v_owner FROM public.submittal_revisions r
	WHERE r.tenant_id = v_row.tenant_id AND r.id = v_row.submittal_revision_id FOR SHARE;
	IF v_state IS DISTINCT FROM 'draft' THEN
		RAISE EXCEPTION 'the files of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'UPDATE' AND NEW.attachment_id IS DISTINCT FROM OLD.attachment_id THEN
		RAISE EXCEPTION 'a named file cannot be swapped for another' USING ERRCODE = 'check_violation';
	END IF;
	-- Asked when a file is named, not when its role changes: after a hand-over the draft names files
	-- of the company that left, and whoever holds it may still re-role them.
	IF (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.submittal_revision_id IS DISTINCT FROM OLD.submittal_revision_id))
		AND NOT EXISTS (
		SELECT 1 FROM public.grt_attachments a
		WHERE a.tenant_id = v_row.tenant_id AND a.id = v_row.attachment_id
			AND a.record_type = 'submittal_revision' AND a.record_id = v_row.submittal_revision_id
			AND a.uploaded_org_id = v_owner
	) THEN
		RAISE EXCEPTION 'a file is named on its own revision, uploaded by its company' USING ERRCODE = 'check_violation';
	END IF;
	RETURN v_row;
END;
$$;
