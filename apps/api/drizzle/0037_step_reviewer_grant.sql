-- Two additions to the record grants (P-GRT), for records that have parts and for approval chains:
--
-- 1. pm_grants.grant_step_reviewer_access: a company that is not the originator of a record cannot
--    grant on it (GR005), so the decision that opens the next step could not show the record to the
--    next company. This function grants `reviewer`, and only that, to the company of an open step.
-- 2. public.grt_declare_child_table: a table whose rows are parts of one GRT record. It is visible
--    to whoever holds a grant on that record and holds no grant of its own.
--    public.grt_declare_record_parent: a record type that is a part of another record type (a
--    revision of a submittal), so that function 1 can prove the relation.
--
-- SQLSTATEs added to the GR class: GR016 the step is not an open step of an approval of this record
-- or of a part of it (one answer, so it tells nothing about other records' steps), GR017 the step
-- does not name exactly one organisation.
-- Both definer paths read by tenant and project only, through grt_definer_scope.
-- Data: no row is changed.
-- Rollback/restore: before any table is declared with either function, DROP FUNCTION
-- public.grt_declare_child_table, public.grt_declare_record_parent,
-- public.grt_check_part_of, pm_grants.grant_step_reviewer_access and
-- pm_grants.grt_forbid_parent_change; DROP POLICY grt_definer_scope ON grt_workflow_step,
-- grt_workflow_instance and grt_workflow_decision; REVOKE SELECT ON those three tables FROM
-- pm_grant_definer. After that, restore the pre-migration backup.

-- Each changed table is named for the schema-versus-snapshot check.
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "grt_workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("grt_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "status", "cycle") ON "grt_workflow_instance" TO "pm_grant_definer";--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "grt_workflow_step" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("grt_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "instance_id", "stage_index", "cycle", "status", "candidates", "record_type", "record_id") ON "grt_workflow_step" TO "pm_grant_definer";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "grt_workflow_decision" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("grt_workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "step_id", "actor_organisation_id") ON "grt_workflow_decision" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
-- TG_ARGV[0] is the record type of the parent, TG_ARGV[1] the column that names it. The first is
-- not read here: it is what the grant function and the fitness rules read from the declaration.
CREATE FUNCTION "pm_grants"."grt_forbid_parent_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF to_jsonb(NEW) ->> TG_ARGV[1] IS DISTINCT FROM to_jsonb(OLD) ->> TG_ARGV[1] THEN
		RAISE EXCEPTION 'the parent of a part of a GRT record cannot change' USING ERRCODE = 'GR010';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
-- Where its authority comes from: the workflow rows. At database level any holder of a record may
-- insert such rows, so this guards against an application fault, not against direct SQL; in the
-- application the engine is their only writer. Parts follow the grants of their record, so what a
-- role may do with a part is the module's rule.
CREATE FUNCTION "pm_grants"."grant_step_reviewer_access"(p_step_id uuid, p_record_type text, p_record_id uuid)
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
	-- The originator, or a company that really decided an earlier stage of this cycle. Being one of a
	-- step's candidates is not deciding, and a sibling step is not an earlier one.
	IF NOT v_originator AND NOT EXISTS (
		SELECT 1 FROM public.grt_workflow_decision dc
		JOIN public.grt_workflow_step d
			ON d.tenant_id = dc.tenant_id AND d.project_id = dc.project_id AND d.id = dc.step_id
		WHERE dc.tenant_id = v_tenant AND dc.project_id = v_project
			AND dc.actor_organisation_id = v_caller AND d.instance_id = v_step.instance_id
			AND d.cycle = v_step.cycle AND d.stage_index < v_step.stage_index
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the calling organisation may not pass the record on' USING ERRCODE = 'GR005';
	END IF;
	SELECT array_agg(DISTINCT (c ->> 'organisationId')::uuid) INTO v_orgs
	FROM jsonb_array_elements(v_step.candidates) AS c;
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
REVOKE ALL ON FUNCTION "pm_grants"."grt_forbid_parent_change"() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."grant_step_reviewer_access"(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."grant_step_reviewer_access"(uuid, text, uuid) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."grt_forbid_parent_change"() TO "pm_migrator";--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
-- The shape both declarations need: ordinary table under forced row security, the three uuid keys,
-- a NOT NULL uuid parent column, and a foreign key (tenant, project, parent) to the parent.
CREATE FUNCTION "public"."grt_check_part_of"(p_table regclass, p_parent regclass, p_parent_column text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = p_table AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity) THEN
		RAISE EXCEPTION '% must be an ordinary table with row-level security enabled and forced', p_table USING ERRCODE = 'GR002';
	END IF;
	-- A parent column named like a key would count once, so the four columns below must be distinct.
	IF (SELECT count(*) FROM pg_attribute a
		WHERE a.attrelid = p_table AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull
			AND a.atttypid = 'uuid'::regtype AND a.attname IN ('id', 'tenant_id', 'project_id', p_parent_column)) <> 4 THEN
		RAISE EXCEPTION '% needs NOT NULL uuid columns id, tenant_id, project_id and %', p_table, p_parent_column USING ERRCODE = 'GR002';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint k
		WHERE k.contype = 'f' AND k.conrelid = p_table AND k.confrelid = p_parent
			AND (SELECT array_agg((a.attname || '>' || f.attname)::text ORDER BY (a.attname || '>' || f.attname)::text)
				FROM unnest(k.conkey, k.confkey) AS pair(child_key, parent_key)
				JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = pair.child_key
				JOIN pg_attribute f ON f.attrelid = k.confrelid AND f.attnum = pair.parent_key)
			= (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY['tenant_id>tenant_id', 'project_id>project_id', p_parent_column || '>id']) AS x)
	) THEN
		RAISE EXCEPTION '% needs a foreign key (tenant_id, project_id, %) to % (tenant_id, project_id, id)', p_table, p_parent_column, p_parent USING ERRCODE = 'GR002';
	END IF;
END;
$$;--> statement-breakpoint
CREATE FUNCTION "public"."grt_declare_child_table"(p_table regclass, p_parent_type text, p_parent_column text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_parent regclass := pm_grants.grt_record_table(p_parent_type);
	v_name text;
	v_using text;
	v_check text;
	v_has_rows boolean;
BEGIN
	IF v_parent IS NULL THEN
		RAISE EXCEPTION 'grt_declare_child_table: record type % is not a declared GRT table', p_parent_type USING ERRCODE = 'GR003';
	END IF;
	PERFORM public.grt_check_part_of(p_table, v_parent, p_parent_column);
	IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = p_table AND t.tgname IN ('grt_originator_required', 'grt_child_of')) THEN
		RAISE EXCEPTION 'grt_declare_child_table: % is already declared', p_table USING ERRCODE = 'GR002';
	END IF;
	EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s)', p_table) INTO v_has_rows;
	IF v_has_rows THEN
		RAISE EXCEPTION 'grt_declare_child_table: % already holds rows; declare a table while it is empty', p_table USING ERRCODE = 'GR002';
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = p_table AND p.polname = 'tenant_project_scope' AND p.polpermissive) THEN
		RAISE EXCEPTION 'grt_declare_child_table: % lacks the PERMISSIVE tenant_project_scope policy', p_table USING ERRCODE = 'GR002';
	END IF;
	SELECT c.relname INTO v_name FROM pg_class c WHERE c.oid = p_table;
	SELECT pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid) INTO v_using, v_check
	FROM pg_policy p WHERE p.polrelid = p_table AND p.polname = 'grt_record_grant' AND NOT p.polpermissive AND p.polcmd = '*';
	-- Read and write both ask for a grant on the parent: a part has no originator trigger to lean on.
	IF coalesce(position(format('record_type = %L::text', p_parent_type) IN v_using), 0) = 0
		OR coalesce(position(format('record_id = %I.%I', v_name, p_parent_column) IN v_using), 0) = 0
		OR coalesce(position(format('record_type = %L::text', p_parent_type) IN v_check), 0) = 0
		OR coalesce(position(format('record_id = %I.%I', v_name, p_parent_column) IN v_check), 0) = 0 THEN
		RAISE EXCEPTION 'grt_declare_child_table: % lacks the RESTRICTIVE grt_record_grant policy on its parent %', p_table, p_parent_type USING ERRCODE = 'GR002';
	END IF;
	EXECUTE format('CREATE TRIGGER grt_identity_immutable BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION pm_grants.grt_forbid_identity_change()', p_table);
	EXECUTE format('CREATE TRIGGER grt_child_of BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION pm_grants.grt_forbid_parent_change(%L, %L)', p_table, p_parent_type, p_parent_column);
END;
$$;--> statement-breakpoint
CREATE FUNCTION "public"."grt_declare_record_parent"(p_record_type text, p_parent_type text, p_parent_column text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_table regclass := pm_grants.grt_record_table(p_record_type);
	v_parent regclass := pm_grants.grt_record_table(p_parent_type);
BEGIN
	IF v_table IS NULL OR v_parent IS NULL OR p_record_type = p_parent_type THEN
		RAISE EXCEPTION 'grt_declare_record_parent: % and % must be two declared record types', p_record_type, p_parent_type USING ERRCODE = 'GR003';
	END IF;
	PERFORM public.grt_check_part_of(v_table, v_parent, p_parent_column);
	IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = v_table AND t.tgname = 'grt_record_parent') THEN
		RAISE EXCEPTION 'grt_declare_record_parent: % already has a parent', p_record_type USING ERRCODE = 'GR002';
	END IF;
	EXECUTE format('GRANT SELECT (%I) ON %s TO pm_grant_definer', p_parent_column, v_table);
	EXECUTE format('CREATE TRIGGER grt_record_parent BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION pm_grants.grt_forbid_parent_change(%L, %L)', v_table, p_parent_type, p_parent_column);
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."grt_check_part_of"(regclass, regclass, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."grt_declare_child_table"(regclass, text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."grt_declare_record_parent"(text, text, text) FROM PUBLIC;
