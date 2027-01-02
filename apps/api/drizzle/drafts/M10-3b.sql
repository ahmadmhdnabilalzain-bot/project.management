-- M10-3b: the emergency list keeps whoever has no recorded exit, however long ago they came in
-- (`attendance-presence`). It asks for the last counted swipe and the last waiting arrival of each
-- worker the company holds, one index probe each. Without these indexes a probe reads every event.
--
-- record_manual_attendance() also takes a typed exit after the assignment ended, while the worker
-- has an arrival without an exit: a night shift of the last day is closed with its true time.
--
-- Data: none; two indexes on an append-only table. Their creation locks writes to
-- "attendance_event" for as long as it takes to read it once.
-- Rollback: DROP INDEX "attendance_event_worker_idx", "attendance_event_waiting_idx"; restore
-- record_manual_attendance() from 0066; DROP POLICY "attendance_definer_read" ON
-- "attendance_event_decision"; revoke the column grants below from "pm_grant_definer".
CREATE INDEX "attendance_event_worker_idx" ON "attendance_event" USING btree ("tenant_id","project_id","worker_id","id");--> statement-breakpoint
CREATE INDEX "attendance_event_waiting_idx" ON "attendance_event" USING btree ("tenant_id","project_id","worker_id","id") WHERE "attendance_event"."verification" = 'unverified' and "attendance_event"."direction" = 'in';--> statement-breakpoint
-- Row security is on already. The statement tells the schema check that this draft changes the
-- table (drizzle/drafts/README.md, RULINGS section 11): a policy alone does not.
ALTER TABLE "attendance_event_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "attendance_event_decision" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "event_id", "decision") ON "attendance_event_decision" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("employer_org_id", "direction", "device_time", "verification", "unverified_reason", "corrects_event_id") ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
-- The function of 0066, unchanged but for the exit of an open arrival.
CREATE OR REPLACE FUNCTION "pm_grants"."record_manual_attendance"(p_worker_id uuid, p_time timestamptz,
	p_direction text, p_reason text, p_entered_by uuid, p_corrects uuid)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_time timestamptz := date_trunc('milliseconds', p_time);
	v_day date := (p_time AT TIME ZONE 'Asia/Dubai')::date;
	v_employer uuid;
	v_event uuid;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'record_manual_attendance needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'record_manual_attendance needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	-- Shared with grant and revoke, exclusive in a removal. Taken before the participation check.
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'record_manual_attendance: the calling organisation has no active participation with a login' USING ERRCODE = 'GR014';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.memberships m
		WHERE m.tenant_id = v_tenant AND m.user_id = p_entered_by AND m.organisation_id = v_caller
			AND m.status = 'active' AND m.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'an entry is typed by a member of the holder' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_hand_outsider';
	END IF;
	IF v_time > now() + interval '5 minutes' THEN
		RAISE EXCEPTION 'an attendance entry cannot lie ahead' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_hand_in_future';
	END IF;
	SELECT a.employer_org_id INTO v_employer FROM public.project_person a
	WHERE a.tenant_id = v_tenant AND a.project_id = v_project AND a.owner_org_id = v_caller
		AND a.worker_id = p_worker_id AND a.status <> 'planned'
		AND a.from_date <= v_day AND (a.to_date IS NULL OR a.to_date >= v_day)
	ORDER BY a.from_date DESC
	LIMIT 1;
	-- A shift that outlasts its assignment is still closed with its true time: an exit is also
	-- taken while an arrival the holder has of this worker has no exit that counts after it.
	IF v_employer IS NULL AND p_direction = 'out' THEN
		SELECT e.employer_org_id INTO v_employer FROM public.attendance_event e
		LEFT JOIN public.attendance_event_decision d ON d.tenant_id = e.tenant_id AND d.event_id = e.id
		WHERE e.tenant_id = v_tenant AND e.project_id = v_project AND e.worker_id = p_worker_id
			AND e.holder_org_id = v_caller AND e.direction = 'in' AND e.device_time < v_time
			-- A refused entry, a row of a refused file and a corrected event are no arrival.
			AND d.decision IS DISTINCT FROM 'rejected'
			AND e.unverified_reason IS DISTINCT FROM 'IMPORT_REJECTED'
			AND NOT EXISTS (
				SELECT 1 FROM public.attendance_event c
				JOIN public.attendance_event_decision cd ON cd.tenant_id = c.tenant_id AND cd.event_id = c.id
				WHERE c.tenant_id = e.tenant_id AND c.project_id = e.project_id
					AND c.corrects_event_id = e.id AND cd.decision = 'confirmed'
			)
			AND NOT EXISTS (
				SELECT 1 FROM public.attendance_event o
				LEFT JOIN public.attendance_event_decision od ON od.tenant_id = o.tenant_id AND od.event_id = o.id
				WHERE o.tenant_id = e.tenant_id AND o.project_id = e.project_id AND o.worker_id = e.worker_id
					AND o.direction = 'out' AND o.device_time > e.device_time
					AND (od.decision = 'confirmed' OR (od.decision IS NULL AND o.verification = 'verified'))
			)
		ORDER BY e.device_time DESC
		LIMIT 1;
	END IF;
	IF v_employer IS NULL THEN
		RAISE EXCEPTION 'the company holds no such worker deployed on that day' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_hand_worker';
	END IF;
	IF p_corrects IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.attendance_event e
		WHERE e.tenant_id = v_tenant AND e.project_id = v_project AND e.id = p_corrects
			AND e.holder_org_id = v_caller AND e.worker_id = p_worker_id
	) THEN
		RAISE EXCEPTION 'a correction names an event of the same worker' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_hand_correction';
	END IF;
	v_event := pm_grants.attendance_event_id(v_time);
	INSERT INTO public.attendance_event (id, tenant_id, project_id, worker_ref, worker_id,
		holder_org_id, employer_org_id, direction, verification_method, device_time, received_at,
		skew_seconds, verification, unverified_reason, entry_reason, entered_by, corrects_event_id)
	VALUES (v_event, v_tenant, v_project, p_worker_id::text, p_worker_id, v_caller, v_employer,
		p_direction, 'manual', v_time, date_trunc('milliseconds', now()), 0, 'unverified',
		'MANUAL_PENDING_COSIGN', p_reason, p_entered_by, p_corrects);
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	VALUES (v_tenant, v_project, 'attendance_event', v_event, v_caller, 'originator', v_caller);
	-- As in record_attendance_event: the deferred check must run where the grant is readable.
	SET CONSTRAINTS public.grt_originator_required IMMEDIATE;
	SET CONSTRAINTS public.grt_originator_required DEFERRED;
	RETURN v_event;
END;
$$;--> statement-breakpoint
RESET ROLE;
