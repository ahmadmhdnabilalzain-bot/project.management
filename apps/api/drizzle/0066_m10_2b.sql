-- M10-2a, slice B: attendance typed by hand, its co-signing and the review queue (design
-- docs/design/06-site-attendance.md sections 6 and 7, RULINGS sections 27 and 29).
--
-- A hand entry is an `attendance_event` with no device, made with its originator grant by
-- pm_grants.record_manual_attendance(), as a device's is made by record_attendance_event(). No
-- running role writes the table (named-people privacy: a grant-guarded table). The company comes
-- from the request setting, never an argument, and must hold the worker on the day. A correction
-- is a new row naming the earlier one, which nobody can change. One event has at most one
-- confirmed correction: the decision's trigger takes a lock on the corrected event and looks.
--
-- `attendance_event_decision` is a part of the event (no grants of its own), one per event,
-- insert-only. Its trigger lets only a second member of the holder write it. It cannot tell whether
-- a worker is the user who decides: no record links a sign-in to a worker.
--
-- `grant_own_attendance` closes a leak of 0063: grant_live_reader showed every participant the
-- grants of the project, and an attendance grant says which company had somebody at a gate and,
-- in its record id, when.
--
-- Constraint names raised here are the API's refusal reasons (check_violation).
-- Data: no row is changed. Rows of 0063 satisfy the new constraints.
-- Rollback: only while no hand entry or decision exists: DROP TABLE attendance_event_decision, its
-- trigger function, pm_grants.record_manual_attendance and policy grant_own_attendance, revoke
-- SELECT (worker_id) and the memberships columns from pm_grant_definer, drop the new constraints, index and columns and
-- set the three device columns NOT NULL again. Afterwards restore the pre-migration backup.

ALTER TABLE "record_party_grant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attendance_event_decision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"refusal_reason" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_event_decision_once" UNIQUE("tenant_id","event_id"),
	CONSTRAINT "attendance_event_decision_valid" CHECK ("attendance_event_decision"."decision" in ('confirmed', 'rejected')),
	CONSTRAINT "attendance_event_decision_reason_valid" CHECK ("attendance_event_decision"."refusal_reason" in ('NOT_ON_SITE', 'WRONG_TIME', 'WRONG_WORKER', 'DUPLICATE')),
	CONSTRAINT "attendance_event_decision_reason_matches" CHECK (("attendance_event_decision"."decision" = 'rejected') = ("attendance_event_decision"."refusal_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "attendance_event_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_event" DROP CONSTRAINT "attendance_event_stand_in_matches_actor";--> statement-breakpoint
ALTER TABLE "attendance_event" ALTER COLUMN "device_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_event" ALTER COLUMN "device_seq" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_event" ALTER COLUMN "device_owner_org_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD COLUMN "entry_reason" text;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD COLUMN "entered_by" uuid;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD COLUMN "corrects_event_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_project_id_unique" UNIQUE("tenant_id","project_id","id");--> statement-breakpoint
ALTER TABLE "attendance_event_decision" ADD CONSTRAINT "attendance_event_decision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_event_decision" ADD CONSTRAINT "attendance_event_decision_event_fk" FOREIGN KEY ("tenant_id","project_id","event_id") REFERENCES "public"."attendance_event"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_event_decision" ADD CONSTRAINT "attendance_event_decision_user_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_corrects_fk" FOREIGN KEY ("tenant_id","project_id","corrects_event_id") REFERENCES "public"."attendance_event"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_entered_by_fk" FOREIGN KEY ("tenant_id","entered_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_event_corrects_idx" ON "attendance_event" USING btree ("tenant_id","corrects_event_id") WHERE "attendance_event"."corrects_event_id" is not null;--> statement-breakpoint
CREATE INDEX "attendance_event_hand_queue_idx" ON "attendance_event" USING btree ("tenant_id","project_id","holder_org_id","received_at","id") WHERE "attendance_event"."device_id" is null;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_device_together" CHECK (num_nulls("attendance_event"."device_id", "attendance_event"."device_seq", "attendance_event"."device_owner_org_id") in (0, 3));--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_hand_entry" CHECK (case when "attendance_event"."device_id" is null then num_nonnulls("attendance_event"."entry_reason", "attendance_event"."entered_by", "attendance_event"."holder_org_id") = 3 and "attendance_event"."verification_method" = 'manual' and "attendance_event"."assurance" is null else num_nonnulls("attendance_event"."entry_reason", "attendance_event"."entered_by", "attendance_event"."corrects_event_id") = 0 end);--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_entry_reason_valid" CHECK ("attendance_event"."entry_reason" in ('DEVICE_UNAVAILABLE', 'FORGOT_TO_SWIPE', 'CREDENTIAL_PROBLEM', 'WRONG_RECORD'));--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_correction_named" CHECK (("attendance_event"."entry_reason" is not distinct from 'WRONG_RECORD') = ("attendance_event"."corrects_event_id" is not null));--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_stand_in_matches_actor" CHECK (case when "attendance_event"."device_id" is null then num_nonnulls("attendance_event"."acting_org_id", "attendance_event"."no_stand_in_reason") = 0 else ("attendance_event"."acting_org_id" is null) = ("attendance_event"."no_stand_in_reason" is not null) end);--> statement-breakpoint
CREATE POLICY "grant_own_attendance" ON "record_party_grant" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "record_party_grant"."record_type" = 'attendance_event' then "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid else true end);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_event_decision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "attendance_event_decision" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "attendance_event_decision"."tenant_id"
        and "record_party_grant"."project_id" = "attendance_event_decision"."project_id"
        and "record_party_grant"."record_type" = 'attendance_event'
        and "record_party_grant"."record_id" = "attendance_event_decision"."event_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("attendance_event_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "attendance_event_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "attendance_event_decision"."tenant_id"
        and "record_party_grant"."project_id" = "attendance_event_decision"."project_id"
        and "record_party_grant"."record_type" = 'attendance_event'
        and "record_party_grant"."record_id" = "attendance_event_decision"."event_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "attendance_event_decision" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "attendance_event_decision" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "attendance_event_decision" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE FUNCTION "public"."attendance_decision_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_entered_by uuid;
	v_corrects uuid;
BEGIN
	NEW.decided_at := now();
	SELECT e.entered_by, e.corrects_event_id INTO v_entered_by, v_corrects FROM public.attendance_event e
	WHERE e.tenant_id = NEW.tenant_id AND e.project_id = NEW.project_id AND e.id = NEW.event_id
		AND e.device_id IS NULL AND e.holder_org_id = v_party;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'no entry of your company waits under this id' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_decision_not_waiting';
	END IF;
	IF v_entered_by = NEW.decided_by THEN
		RAISE EXCEPTION 'nobody co-signs what they typed' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_decision_own_entry';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.memberships m
		WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.decided_by
			AND m.organisation_id = v_party AND m.status = 'active' AND m.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'a member of the holder co-signs' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_decision_outsider';
	END IF;
	IF NEW.decision = 'confirmed' AND v_corrects IS NOT NULL THEN
		-- Two confirmations at once wait for each other here; the second then sees the first
		-- (read committed: each statement takes a new snapshot).
		PERFORM pg_advisory_xact_lock(hashtextextended('pm.attendance.correction:' || NEW.tenant_id::text || ':' || v_corrects::text, 0));
		IF EXISTS (
			SELECT 1 FROM public.attendance_event e
			JOIN public.attendance_event_decision d ON d.tenant_id = e.tenant_id AND d.event_id = e.id
			WHERE e.tenant_id = NEW.tenant_id AND e.project_id = NEW.project_id
				AND e.corrects_event_id = v_corrects AND e.id <> NEW.event_id AND d.decision = 'confirmed'
		) THEN
			RAISE EXCEPTION 'this event has a confirmed correction already' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_correction_confirmed';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."attendance_decision_guard"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "attendance_decision_guard" BEFORE INSERT ON "attendance_event_decision"
FOR EACH ROW EXECUTE FUNCTION "public"."attendance_decision_guard"();--> statement-breakpoint
ALTER TABLE "attendance_event_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('attendance_event_decision'::regclass, 'attendance_event', 'event_id');--> statement-breakpoint
GRANT SELECT, INSERT ON "attendance_event_decision" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("worker_id") ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "user_id", "organisation_id", "status", "deleted_at") ON "memberships" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."record_manual_attendance"(p_worker_id uuid, p_time timestamptz,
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
REVOKE ALL ON FUNCTION "pm_grants"."record_manual_attendance"(uuid, timestamptz, text, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."record_manual_attendance"(uuid, timestamptz, text, text, uuid, uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
RESET ROLE;
