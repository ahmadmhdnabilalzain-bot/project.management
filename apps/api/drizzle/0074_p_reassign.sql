-- Reassigning an approval step (ADR-0014 D2): a step whose people left is resolved again.
--
-- 1. The step tables keep who reassigned a step, why, and from whom to whom. The audit chain holds
--    only hashes, so this is where an auditor reads them. Append only.
-- 2. A step is handed out again, so "one work item per step and person" holds for open items only.
-- 3. grant_step_reviewer_access may be called again when the step's company already holds the
--    record. It widens nothing: the caller holds the record and the insert does nothing.
-- 4. workflow_stuck_instances(): the operator's check for open approvals with no open step.
--    Ids only, the transaction's tenant, nothing where a company is bound. It changes nothing.
--
-- Data: the new column is empty on every existing step. No row is changed.
-- Rollback/restore: before the first reassignment, drop the triggers, the function
-- workflow_reassignments_append_only, workflow_stuck_instances() with its definer_stuck_read
-- policies and column grants, and the column, restore the two unique constraints and the
-- function of 0037. After that, restore the pre-migration backup.

ALTER TABLE "workflow_step" ADD COLUMN "reassignments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_reassignments_list" CHECK (jsonb_typeof("workflow_step"."reassignments") = 'array');--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "reassignments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD CONSTRAINT "grt_workflow_step_reassignments_list" CHECK (jsonb_typeof("grt_workflow_step"."reassignments") = 'array');--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "reassignments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD CONSTRAINT "con_workflow_step_reassignments_list" CHECK (jsonb_typeof("con_workflow_step"."reassignments") = 'array');--> statement-breakpoint
GRANT UPDATE ("reassignments") ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_app";--> statement-breakpoint
CREATE FUNCTION "workflow_reassignments_append_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.reassignments IS DISTINCT FROM OLD.reassignments
		AND (NEW.reassignments - (-1)) IS DISTINCT FROM OLD.reassignments THEN
		RAISE EXCEPTION 'the reassignments of a step are append only' USING ERRCODE = 'integrity_constraint_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "workflow_step_reassignments_append_only" BEFORE UPDATE ON "workflow_step" FOR EACH ROW EXECUTE FUNCTION "workflow_reassignments_append_only"();--> statement-breakpoint
CREATE TRIGGER "grt_workflow_step_reassignments_append_only" BEFORE UPDATE ON "grt_workflow_step" FOR EACH ROW EXECUTE FUNCTION "workflow_reassignments_append_only"();--> statement-breakpoint
CREATE TRIGGER "con_workflow_step_reassignments_append_only" BEFORE UPDATE ON "con_workflow_step" FOR EACH ROW EXECUTE FUNCTION "workflow_reassignments_append_only"();--> statement-breakpoint
ALTER TABLE "work_item" DROP CONSTRAINT "work_item_step_user_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "work_item_step_user_uq" ON "work_item" USING btree ("tenant_id","step_id","owner_user_id") WHERE "work_item"."status" = 'open';--> statement-breakpoint
ALTER TABLE "con_work_item" DROP CONSTRAINT "con_work_item_step_user_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "con_work_item_step_user_uq" ON "con_work_item" USING btree ("tenant_id","step_id","owner_user_id") WHERE "con_work_item"."status" = 'open';--> statement-breakpoint
-- The ALTERs change nothing (row security is on). They name the tables whose policies change
-- here, so the snapshot check knows this draft describes them (RULINGS section 11).
ALTER TABLE "workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "grt_workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("grt_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "con_workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("con_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "workflow_step" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "grt_workflow_step" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("grt_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_stuck_read" ON "con_workflow_step" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("con_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "record_type", "record_id", "status", "cycle") ON "workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "record_type", "record_id", "status", "cycle") ON "grt_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "record_type", "record_id", "status", "cycle") ON "con_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "instance_id", "cycle", "status") ON "workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "instance_id", "cycle", "status") ON "grt_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "instance_id", "cycle", "status") ON "con_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
CREATE FUNCTION "workflow_stuck_instances"()
RETURNS TABLE (instance_class text, instance_id uuid, project_id uuid, record_type text, record_id uuid, unassignable_steps integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT 'wsh'::text, i.id, i.project_id, i.record_type, i.record_id,
		(SELECT count(*)::integer FROM public.workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'unassignable')
	FROM public.workflow_instance i
	WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid AND i.status = 'open'
		AND nullif(current_setting('app.party_org_id', true), '') IS NULL
		AND NOT EXISTS (SELECT 1 FROM public.workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'open')
	UNION ALL
	SELECT 'grt'::text, i.id, i.project_id, i.record_type, i.record_id,
		(SELECT count(*)::integer FROM public.grt_workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'unassignable')
	FROM public.grt_workflow_instance i
	WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid AND i.status = 'open'
		AND nullif(current_setting('app.party_org_id', true), '') IS NULL
		AND NOT EXISTS (SELECT 1 FROM public.grt_workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'open')
	UNION ALL
	SELECT 'con'::text, i.id, i.project_id, i.record_type, i.record_id,
		(SELECT count(*)::integer FROM public.con_workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'unassignable')
	FROM public.con_workflow_instance i
	WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid AND i.status = 'open'
		AND nullif(current_setting('app.party_org_id', true), '') IS NULL
		AND NOT EXISTS (SELECT 1 FROM public.con_workflow_step s
		  WHERE s.tenant_id = i.tenant_id AND s.instance_id = i.id AND s.cycle = i.cycle AND s.status = 'open')
$$;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_stuck_instances"() OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_stuck_instances"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_stuck_instances"() TO "pm_app";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."grant_step_reviewer_access"(p_step_id uuid, p_record_type text, p_record_id uuid)
RETURNS TABLE (o_org_id uuid, o_changed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	-- A deemed decision opens the next step from the timer's transaction (as grt_caller_may_write).
	v_system boolean := coalesce(nullif(current_setting('app.system_writer', true), '') = 'workflow_timer', false);
	v_step record;
	v_table regclass;
	v_column text;
	v_found boolean;
	v_holds boolean;
	v_originator boolean;
	v_orgs uuid[];
	v_inserted integer;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'grant_step_reviewer_access needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	IF p_step_id IS NULL OR p_record_id IS NULL OR p_record_type IS NULL
		OR p_record_type !~ '^[a-z][a-z0-9_]{0,62}$' THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: invalid argument' USING ERRCODE = 'GR002';
	END IF;
	-- The lock of the project's grants (as grant_record_access in P-GRTX). The removal of a party's
	-- last appointment takes it alone, so the participant checks below see a removal that came first,
	-- and a removal that comes later revokes this grant.
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));
	IF NOT v_system AND NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the calling organisation has no active participation with a login' USING ERRCODE = 'GR014';
	END IF;
	v_table := pm_grants.grt_record_table(p_record_type);
	IF v_table IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: record type % is not a declared GRT table', p_record_type USING ERRCODE = 'GR003';
	END IF;
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants:' || v_tenant::text || ':' || p_record_type || ':' || p_record_id::text, 0));
	EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r WHERE r.tenant_id = $1 AND r.project_id = $2 AND r.id = $3)', v_table)
		INTO v_found USING v_tenant, v_project, p_record_id;
	SELECT coalesce(bool_or(true), false), coalesce(bool_or(g.grant_role = 'originator'), false)
	INTO v_holds, v_originator
	FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id AND g.org_id = v_caller;
	-- One answer for a record that is missing and one the caller holds no grant on.
	IF NOT v_found OR NOT v_holds THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: record not found' USING ERRCODE = 'GR004';
	END IF;
	-- The open step of an approval that is open, in that approval's current cycle.
	SELECT s.instance_id, s.cycle, s.stage_index, s.candidates, s.record_type, s.record_id INTO v_step
	FROM public.grt_workflow_step s
	JOIN public.grt_workflow_instance i
		ON i.tenant_id = s.tenant_id AND i.project_id = s.project_id AND i.id = s.instance_id
	WHERE s.tenant_id = v_tenant AND s.project_id = v_project AND s.id = p_step_id
		AND s.status = 'open' AND i.status = 'open' AND i.cycle = s.cycle;
	v_found := FOUND;
	-- The record of the instance itself, or a record type declared as a part of it.
	IF v_found AND NOT (p_record_type = v_step.record_type AND p_record_id = v_step.record_id) THEN
		SELECT split_part(encode(t.tgargs, 'escape'), E'\\000', 2) INTO v_column
		FROM pg_catalog.pg_trigger t
		WHERE t.tgrelid = v_table AND t.tgname = 'grt_record_parent' AND NOT t.tgisinternal
			AND split_part(encode(t.tgargs, 'escape'), E'\\000', 1) = v_step.record_type;
		v_found := false;
		IF v_column IS NOT NULL THEN
			EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r WHERE r.tenant_id = $1 AND r.project_id = $2 AND r.id = $3 AND r.%I = $4)', v_table, v_column)
				INTO v_found USING v_tenant, v_project, p_record_id, v_step.record_id;
		END IF;
	END IF;
	IF NOT v_found THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: not an open step of this record' USING ERRCODE = 'GR016';
	END IF;
	-- Anyone can file a part of their own under a record they cannot see and be its originator. So a
	-- part is passed on only by a company that holds the record under review too. The answer is the
	-- one for any step that is not open, so it tells nothing about the step either.
	IF NOT (p_record_type = v_step.record_type AND p_record_id = v_step.record_id) AND NOT EXISTS (
		SELECT 1 FROM public.record_party_grant g
		WHERE g.tenant_id = v_tenant AND g.project_id = v_project
			AND g.record_type = v_step.record_type AND g.record_id = v_step.record_id AND g.org_id = v_caller
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: not an open step of this record' USING ERRCODE = 'GR016';
	END IF;
	SELECT array_agg(DISTINCT (c ->> 'organisationId')::uuid) INTO v_orgs
	FROM jsonb_array_elements(v_step.candidates) AS c;
	-- The originator, or a company that really decided an earlier stage of this cycle. Being one of a
	-- step's candidates is not deciding, and a sibling step is not an earlier one.
	-- Nothing is passed on when the step's company holds the record already: the insert below then
	-- changes nothing. So a step can be reassigned by its own company and by the host.
	IF NOT v_originator AND NOT EXISTS (
		SELECT 1 FROM public.record_party_grant g
		WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.record_type = p_record_type
			AND g.record_id = p_record_id AND cardinality(v_orgs) = 1 AND g.org_id = v_orgs[1]
	) AND NOT EXISTS (
		SELECT 1 FROM public.grt_workflow_decision dc
		JOIN public.grt_workflow_step d
			ON d.tenant_id = dc.tenant_id AND d.project_id = dc.project_id AND d.id = dc.step_id
		WHERE dc.tenant_id = v_tenant AND dc.project_id = v_project
			AND dc.actor_organisation_id = v_caller AND d.instance_id = v_step.instance_id
			AND d.cycle = v_step.cycle AND d.stage_index < v_step.stage_index
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the calling organisation may not pass the record on' USING ERRCODE = 'GR005';
	END IF;
	IF coalesce(cardinality(v_orgs), 0) <> 1 OR v_orgs[1] IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the step does not name exactly one organisation' USING ERRCODE = 'GR017';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_orgs[1]
			AND p.status = 'active' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the organisation of the step is not an active participant' USING ERRCODE = 'GR006';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_orgs[1]
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the organisation of the step has no login' USING ERRCODE = 'GR012';
	END IF;
	-- A company that already holds the record keeps its role: nothing to widen.
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	VALUES (v_tenant, v_project, p_record_type, p_record_id, v_orgs[1], 'reviewer', v_caller)
	ON CONFLICT (tenant_id, project_id, record_type, record_id, org_id) DO NOTHING;
	GET DIAGNOSTICS v_inserted = ROW_COUNT;
	RETURN QUERY SELECT v_orgs[1], v_inserted = 1;
END;
$$;--> statement-breakpoint
RESET ROLE;
