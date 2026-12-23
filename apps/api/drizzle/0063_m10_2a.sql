-- M10-2a, slice A: attendance events (design docs/design/06-site-attendance.md section 2.5, the
-- leader's rulings on #315).
--
-- `attendance_event` is a GRT record made from one inbox row by
-- pm_grants.record_attendance_event() in the ingest transaction. No running role can insert,
-- change or delete one. The function is owned by pm_grant_definer, the only writer of record
-- grants, and reads ids and facts, never a name. It takes a device and a sequence number, so a
-- caller can only make the event the inbox row already describes.
--
-- Grants (ruling 1): the holder of the worker is the originator. The company acting for the
-- device is the addressee when it is another company and neither developer nor consultant. An
-- event of nobody on the project goes to the company acting for the device. A trigger on
-- record_party_grant (named-people-privacy.md section 3) refuses a developer or consultant
-- everything else, whoever writes the grant (GR018).
--
-- One exception to "a record has an originator": an event with no holder and no acting company is
-- stored (attendance is evidence for pay) with NO grant, so nobody reads it and it blocks no
-- removal; no_stand_in_reason says why. The condition of the originator trigger decides it, from
-- columns only the definer writes, and the grant guard refuses any later grant on such an event
-- (GR004, as for a record that is not there). A hand-over will have to change the guard.
--
-- The id of an event starts with its device time (UUIDv7 layout, held by a CHECK), so a list
-- walks the caller's own grants newest first and reads no event it does not show.
--
-- The company acting for a device is its owner while the owner takes part with a login. For a
-- record-only or removed owner it is the company that enrolled the device, else the one main
-- contractor of the project, else nobody: never a choice by ID order (RULINGS section 29). A
-- removed company gets no new grant; the worker of a holder that is removed, or only invited,
-- counts as nobody on the project.
--
-- A removed company that is the only originator of an event cannot be taken off the project (0035),
-- as for every GRT record. Until a hand-over exists, the company is suspended instead.
--
-- Data: inbox rows stored before this migration get no event (no production installation).
-- attendance_devices.enrolled_by_org_id stays null for devices enrolled before it.
-- Rollback: DROP the functions and the triggers on record_party_grant and attendance_devices, DROP
-- TABLE attendance_event (and delete its grants), drop record_party_grant_attendance_idx and the
-- four attendance_definer_read policies, revoke the column grants below and drop
-- attendance_devices.enrolled_by_org_id. The inbox is not touched.

CREATE TABLE "attendance_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"device_seq" bigint NOT NULL,
	"device_owner_org_id" uuid NOT NULL,
	"acting_org_id" uuid,
	"no_stand_in_reason" text,
	"worker_ref" text NOT NULL,
	"worker_id" uuid,
	"holder_org_id" uuid,
	"employer_org_id" uuid,
	"direction" text NOT NULL,
	"verification_method" text NOT NULL,
	"assurance" text,
	"device_time" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"skew_seconds" integer NOT NULL,
	"verification" text NOT NULL,
	"unverified_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_event_inbox_unique" UNIQUE("tenant_id","device_id","device_seq"),
	CONSTRAINT "attendance_event_direction_valid" CHECK ("attendance_event"."direction" in ('in', 'out')),
	CONSTRAINT "attendance_event_method_valid" CHECK ("attendance_event"."verification_method" in ('device_verified', 'card', 'qr', 'manual')),
	CONSTRAINT "attendance_event_assurance_valid" CHECK ("attendance_event"."assurance" in ('device_verified', 'attended_qr', 'unattended_qr', 'vendor_asserted')),
	CONSTRAINT "attendance_event_verification_valid" CHECK ("attendance_event"."verification" in ('verified', 'unverified')),
	CONSTRAINT "attendance_event_reason_valid" CHECK ("attendance_event"."unverified_reason" in ('WORKER_UNMAPPED', 'WORKER_NOT_DEPLOYED', 'MANUAL_PENDING_COSIGN', 'LIST_STALE', 'LATE_FROM_REVOKED_DEVICE', 'CLOCK_SKEW', 'SEQ_GAP', 'EMPLOYER_INACTIVE')),
	CONSTRAINT "attendance_event_reason_matches_state" CHECK (("attendance_event"."verification" = 'verified') = ("attendance_event"."unverified_reason" is null)),
	CONSTRAINT "attendance_event_stand_in_reason_valid" CHECK ("attendance_event"."no_stand_in_reason" in ('NO_MAIN_CONTRACTOR', 'SEVERAL_MAIN_CONTRACTORS', 'OTHER_MAIN_CONTRACTOR')),
	CONSTRAINT "attendance_event_stand_in_matches_actor" CHECK (("attendance_event"."acting_org_id" is null) = ("attendance_event"."no_stand_in_reason" is not null)),
	CONSTRAINT "attendance_event_person_together" CHECK (num_nulls("attendance_event"."worker_id", "attendance_event"."holder_org_id", "attendance_event"."employer_org_id") in (0, 3)),
	CONSTRAINT "attendance_event_id_is_device_time" CHECK (substring(uuid_send("attendance_event"."id") from 1 for 6) = substring(int8send(floor(extract(epoch from "attendance_event"."device_time") * 1000)::bigint) from 3))
);
--> statement-breakpoint
ALTER TABLE "attendance_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_device_fk" FOREIGN KEY ("tenant_id","project_id","device_id") REFERENCES "public"."attendance_devices"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The list of one company's events, newest first: it ends at the page and passes over no one else's.
CREATE INDEX "record_party_grant_attendance_idx" ON "record_party_grant" USING btree ("tenant_id","project_id","org_id","record_id") WHERE "record_party_grant"."record_type" = 'attendance_event';--> statement-breakpoint
-- The company of the person who enrolled a device: it stands in for a record-only owner. A trigger
-- below fills it from the acting organisation of the enrolling transaction, whatever the statement
-- says, and pm_app holds no UPDATE on it.
ALTER TABLE "attendance_devices" ADD COLUMN "enrolled_by_org_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_enrolled_by_org_fk" FOREIGN KEY ("tenant_id","enrolled_by_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_devices_enrolled_by_org_idx" ON "attendance_devices" USING btree ("tenant_id","enrolled_by_org_id");--> statement-breakpoint
CREATE FUNCTION "public"."attendance_device_set_enrolling_org"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- A restore or a data load runs as another role, with no company bound: it keeps its values.
	IF current_user = 'pm_app' THEN
		NEW.enrolled_by_org_id := nullif(current_setting('app.party_org_id', true), '')::uuid;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."attendance_device_set_enrolling_org"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "attendance_devices_enrolling_org" BEFORE INSERT ON "attendance_devices"
FOR EACH ROW EXECUTE FUNCTION "public"."attendance_device_set_enrolling_org"();--> statement-breakpoint
-- The tables that gain a read policy for the definer, named so that the schema check leaves them
-- to this draft (RULINGS section 11). Each already forces row security: nothing changes here.
ALTER TABLE "attendance_devices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_ingest" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_person" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "attendance_devices" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_devices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_devices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "attendance_ingest" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_ingest"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_ingest"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "project_person" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("project_person"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_person"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "worker" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("worker"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_event" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "attendance_event" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "attendance_event"."tenant_id"
        and "record_party_grant"."project_id" = "attendance_event"."project_id"
        and "record_party_grant"."record_type" = 'attendance_event'
        and "record_party_grant"."record_id" = "attendance_event"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "attendance_event" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "attendance_event" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "attendance_event" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "attendance_event" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "attendance_definer_insert" ON "attendance_event" AS PERMISSIVE FOR INSERT TO "pm_grant_definer" WITH CHECK ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "attendance_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('attendance_event'::regclass, 'attendance_event');--> statement-breakpoint
-- The one exception to the originator rule (see the head of this file; reviewed in
-- test/support/grt-class-fitness.ts). pm_app cannot insert here, and only the function below does.
DROP TRIGGER "grt_originator_required" ON "attendance_event";--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_originator_required" AFTER INSERT ON "attendance_event"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.holder_org_id IS NOT NULL OR NEW.acting_org_id IS NOT NULL)
EXECUTE FUNCTION "pm_grants"."grt_require_originator"('attendance_event');--> statement-breakpoint
GRANT SELECT ON "attendance_event" TO "pm_app";--> statement-breakpoint
GRANT INSERT ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("device_id", "device_seq", "holder_org_id", "acting_org_id") ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "device_id", "device_seq", "worker_ref", "device_time", "received_at", "direction", "verification_method", "skew_seconds", "skew_flagged", "list_state", "quarantined", "employer_inactive") ON "attendance_ingest" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "owner_org_id", "mode", "credential_class", "enrolled_by_org_id") ON "attendance_devices" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "owner_org_id") ON "worker" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "owner_org_id", "employer_org_id", "worker_id", "status", "from_date", "to_date") ON "project_person" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("party_type", "party_class") ON "participants" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
-- Runs with the writer's rights and is not a definer. A grant it cannot justify from what it can
-- read is refused, so it fails closed. An ended appointment says nothing about what a company is
-- now: a removed or deleted participant row does not make it a developer or consultant.
CREATE FUNCTION "pm_grants"."guard_named_person_grant"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- An event that has no originator gets no grant later either. Said as "not found", as for a
	-- record that is not there, and also for one this writer cannot see.
	IF NOT EXISTS (
		SELECT 1 FROM public.attendance_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.project_id = NEW.project_id AND e.id = NEW.record_id
			AND (e.holder_org_id IS NOT NULL OR e.acting_org_id IS NOT NULL)
	) THEN
		RAISE EXCEPTION 'grant of a % record: record not found', NEW.record_type USING ERRCODE = 'GR004';
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
			AND p.organisation_id = NEW.org_id AND p.party_class IN ('developer', 'consultant')
			AND p.status <> 'removed' AND p.deleted_at IS NULL
	) AND NOT EXISTS (
		SELECT 1 FROM public.attendance_event e
		WHERE e.tenant_id = NEW.tenant_id AND e.project_id = NEW.project_id AND e.id = NEW.record_id
			AND (e.holder_org_id = NEW.org_id
				OR (e.holder_org_id IS NULL AND NEW.org_id = e.acting_org_id))
	) THEN
		RAISE EXCEPTION 'a developer or consultant may be granted a % record only for its own people', NEW.record_type
			USING ERRCODE = 'GR018';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
-- A new event id: the device time in milliseconds in its first 48 bits, random after them
-- (the UUIDv7 layout), so that ids sort by device time.
CREATE FUNCTION "pm_grants"."attendance_event_id"(p_device_time timestamptz) RETURNS uuid
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
	SELECT encode(set_bit(set_bit(
		overlay(uuid_send(gen_random_uuid())
			PLACING substring(int8send(floor(extract(epoch from p_device_time) * 1000)::bigint) from 3)
			FROM 1 FOR 6),
		52, 1), 53, 1), 'hex')::uuid
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."attendance_event_id"(timestamptz) FROM PUBLIC;--> statement-breakpoint
-- NULL when the inbox row has its event already, TRUE when one was made and granted, FALSE when
-- one was stored that no company may read.
CREATE FUNCTION "pm_grants"."record_attendance_event"(p_device_id uuid, p_device_seq bigint)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_row record;
	v_device record;
	v_worker uuid;
	v_holder uuid;
	v_employer uuid;
	v_holder_present boolean;
	v_deployed boolean;
	v_reason text;
	v_event uuid;
	v_owner_acts boolean;
	v_actor uuid;
	v_mains uuid[];
	v_no_stand_in text;
	v_originator uuid;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL THEN
		RAISE EXCEPTION 'record_attendance_event needs a tenant and project scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'record_attendance_event needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	SELECT i.worker_ref, i.device_time, i.received_at, i.direction, i.verification_method,
		i.skew_seconds, i.skew_flagged, i.list_state, i.quarantined, i.employer_inactive
	INTO v_row FROM public.attendance_ingest i
	WHERE i.tenant_id = v_tenant AND i.project_id = v_project
		AND i.device_id = p_device_id AND i.device_seq = p_device_seq;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'record_attendance_event: no inbox row %/%', p_device_id, p_device_seq USING ERRCODE = 'GR004';
	END IF;
	SELECT d.owner_org_id, d.mode, d.credential_class, d.enrolled_by_org_id INTO STRICT v_device
	FROM public.attendance_devices d
	WHERE d.tenant_id = v_tenant AND d.project_id = v_project AND d.id = p_device_id;
	-- Shared with grant and revoke, exclusive in a removal (RULINGS section 20).
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));

	-- The reference is a worker id of this project's roster, or it is nobody. The assignment that
	-- covers the day of the event wins over any other.
	SELECT w.id, w.owner_org_id, a.employer_org_id,
		a.status <> 'planned' AND a.from_date <= day.value
			AND (a.to_date IS NULL OR a.to_date >= day.value),
		EXISTS (
			SELECT 1 FROM public.participants p
			WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = w.owner_org_id
				AND p.status IN ('active', 'suspended') AND p.deleted_at IS NULL
		)
	INTO v_worker, v_holder, v_employer, v_deployed, v_holder_present
	FROM public.worker w
	JOIN public.project_person a ON a.tenant_id = w.tenant_id AND a.worker_id = w.id
		AND a.owner_org_id = w.owner_org_id AND a.project_id = v_project
	CROSS JOIN (SELECT (v_row.device_time AT TIME ZONE 'Asia/Dubai')::date AS value) AS day
	WHERE w.tenant_id = v_tenant AND w.id = CASE
		WHEN v_row.worker_ref ~ '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$' THEN v_row.worker_ref::uuid
	END
	ORDER BY 4 DESC, a.from_date DESC
	LIMIT 1;

	v_reason := CASE
		WHEN v_worker IS NULL THEN 'WORKER_UNMAPPED'
		WHEN NOT v_deployed OR NOT v_holder_present THEN 'WORKER_NOT_DEPLOYED'
		WHEN v_row.verification_method = 'manual' THEN 'MANUAL_PENDING_COSIGN'
		-- Only a managed device keeps an authorisation list: from it, no state is not fresh.
		WHEN v_row.list_state = 'stale'
			OR (v_row.list_state IS NULL AND v_device.credential_class IN ('managed', 'managed_web'))
			THEN 'LIST_STALE'
		WHEN v_row.quarantined THEN 'LATE_FROM_REVOKED_DEVICE'
		WHEN v_row.skew_flagged THEN 'CLOCK_SKEW'
		WHEN p_device_seq > 1 AND NOT EXISTS (
			SELECT 1 FROM public.attendance_ingest g
			WHERE g.tenant_id = v_tenant AND g.project_id = v_project
				AND g.device_id = p_device_id AND g.device_seq = p_device_seq - 1
		) THEN 'SEQ_GAP'
		WHEN v_row.employer_inactive THEN 'EMPLOYER_INACTIVE'
	END;
	-- A company that left the project gets nothing new: its worker is nobody on the project, and the
	-- company acting for the device takes the event, with the reference only.
	IF NOT coalesce(v_holder_present, false) THEN
		v_worker := NULL;
		v_holder := NULL;
		v_employer := NULL;
	END IF;

	-- The company acting for the device (see the head of this file).
	v_owner_acts := EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_device.owner_org_id
			AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
	);
	IF v_owner_acts THEN
		v_actor := v_device.owner_org_id;
	ELSIF EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_device.enrolled_by_org_id
			AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		v_actor := v_device.enrolled_by_org_id;
	ELSE
		SELECT array_agg(DISTINCT p.organisation_id) INTO v_mains FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.party_type = 'main_contractor'
			AND p.status IN ('active', 'suspended') AND p.access_mode = 'user' AND p.deleted_at IS NULL;
		IF cardinality(v_mains) = 1 THEN
			v_actor := v_mains[1];
		ELSE
			v_no_stand_in := CASE WHEN v_mains IS NULL THEN 'NO_MAIN_CONTRACTOR' ELSE 'SEVERAL_MAIN_CONTRACTORS' END;
		END IF;
	END IF;
	-- A stand-in never brings a second main contractor to the worker of one.
	IF NOT v_owner_acts AND v_actor <> v_holder AND (
		SELECT count(DISTINCT p.organisation_id) FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id IN (v_actor, v_holder)
			AND p.party_type = 'main_contractor' AND p.status <> 'removed' AND p.deleted_at IS NULL
	) = 2 THEN
		v_actor := NULL;
		v_no_stand_in := 'OTHER_MAIN_CONTRACTOR';
	END IF;

	INSERT INTO public.attendance_event (id, tenant_id, project_id, device_id, device_seq,
		device_owner_org_id, acting_org_id, no_stand_in_reason, worker_ref, worker_id, holder_org_id,
		employer_org_id, direction, verification_method, assurance, device_time, received_at,
		skew_seconds, verification, unverified_reason)
	VALUES (pm_grants.attendance_event_id(v_row.device_time),
		v_tenant, v_project, p_device_id, p_device_seq, v_device.owner_org_id, v_actor,
		v_no_stand_in, v_row.worker_ref, v_worker, v_holder, v_employer, v_row.direction,
		v_row.verification_method,
		CASE v_row.verification_method
			WHEN 'device_verified' THEN 'device_verified'
			WHEN 'card' THEN 'vendor_asserted'
			WHEN 'qr' THEN CASE v_device.mode WHEN 'attended' THEN 'attended_qr' ELSE 'unattended_qr' END
		END,
		v_row.device_time, v_row.received_at, v_row.skew_seconds,
		CASE WHEN v_reason IS NULL THEN 'verified' ELSE 'unverified' END, v_reason)
	ON CONFLICT (tenant_id, device_id, device_seq) DO NOTHING
	RETURNING id INTO v_event;
	IF v_event IS NULL THEN
		RETURN NULL;
	END IF;

	-- An event is never dropped. With no holder and nobody acting it has no originator, and so no
	-- grant at all: not even the owner of the device, which has no login or does not take part.
	v_originator := coalesce(v_holder, v_actor);
	IF v_originator IS NULL THEN
		RETURN false;
	END IF;
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	VALUES (v_tenant, v_project, 'attendance_event', v_event, v_originator, 'originator', v_originator);
	IF v_actor <> v_originator AND NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project
			AND p.organisation_id = v_actor AND p.party_class IN ('developer', 'consultant')
			AND p.status <> 'removed' AND p.deleted_at IS NULL
	) THEN
		INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
		VALUES (v_tenant, v_project, 'attendance_event', v_event, v_actor, 'addressee', v_originator);
	END IF;
	-- The deferred originator check would run at commit as pm_app with no company bound, which
	-- reads no grant. Run it here, where the grants are readable.
	SET CONSTRAINTS public.grt_originator_required IMMEDIATE;
	SET CONSTRAINTS public.grt_originator_required DEFERRED;
	RETURN true;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."record_attendance_event"(uuid, bigint) FROM PUBLIC;--> statement-breakpoint
-- A trigger function: it fires for the writer and nobody calls it.
REVOKE ALL ON FUNCTION "pm_grants"."guard_named_person_grant"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."record_attendance_event"(uuid, bigint) TO "pm_app", "pm_migrator";--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
CREATE TRIGGER "record_party_grant_named_person_guard" BEFORE INSERT OR UPDATE ON "record_party_grant"
FOR EACH ROW WHEN (NEW.record_type = 'attendance_event')
EXECUTE FUNCTION "pm_grants"."guard_named_person_grant"();
