-- Fixes to device attendance (audit findings; ADR-0010 Amendment 1 A4, design 06 sections 4.1 and 4.2).
--
-- 1. An event later than the send time of its batch is flagged TIME_AFTER_SEND: the inbox gains
--    `time_after_send`, the event accepts the reason, and record_attendance_event() gains that one
--    CASE branch. The function is otherwise the one of 0063. CLOCK_SKEW now means the batch skew
--    only, which the API writes into `skew_flagged`.
-- 2. `attendance_ingest_rejected` keeps the scans the platform refuses, one row per distinct
--    payload. Table class WSH, with the grants and row security of the inbox.
--
-- Data: rows and events stored before keep their flags and reasons (events are append-only).
-- Rollback: restore record_attendance_event from 0063, then drop `time_after_send`, narrow the
-- reason check again (only while no event holds TIME_AFTER_SEND) and drop the new table (only
-- while it is empty: its rows are pay evidence).

ALTER TABLE "attendance_ingest" ADD COLUMN "time_after_send" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_event" DROP CONSTRAINT "attendance_event_reason_valid";--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_reason_valid" CHECK ("attendance_event"."unverified_reason" in ('WORKER_UNMAPPED', 'WORKER_NOT_DEPLOYED', 'MANUAL_PENDING_COSIGN', 'LIST_STALE', 'LATE_FROM_REVOKED_DEVICE', 'CLOCK_SKEW', 'TIME_AFTER_SEND', 'SEQ_GAP', 'EMPLOYER_INACTIVE'));--> statement-breakpoint
CREATE TABLE "attendance_ingest_rejected" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"device_seq" bigint NOT NULL,
	"payload_hash" "bytea" NOT NULL,
	"rejection_code" text NOT NULL,
	"worker_ref" text NOT NULL,
	"device_time_as_sent" text NOT NULL,
	"direction" text NOT NULL,
	"verification_method" text NOT NULL,
	"list_state" text,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "attendance_ingest_rejected_pk" PRIMARY KEY("tenant_id","device_id","device_seq","payload_hash"),
	CONSTRAINT "attendance_ingest_rejected_payload_hash_length" CHECK (octet_length("attendance_ingest_rejected"."payload_hash") = 32),
	CONSTRAINT "attendance_ingest_rejected_seq_positive" CHECK ("attendance_ingest_rejected"."device_seq" >= 1),
	CONSTRAINT "attendance_ingest_rejected_code_valid" CHECK ("attendance_ingest_rejected"."rejection_code" in ('SEQUENCE_REUSED', 'DEVICE_TIME_UNREPRESENTABLE')),
	CONSTRAINT "attendance_ingest_rejected_worker_ref_valid" CHECK ("attendance_ingest_rejected"."worker_ref" ~ '^[A-Za-z0-9._:-]{1,64}$'),
	CONSTRAINT "attendance_ingest_rejected_device_time_valid" CHECK ("attendance_ingest_rejected"."device_time_as_sent" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,3})?Z$'),
	CONSTRAINT "attendance_ingest_rejected_direction_valid" CHECK ("attendance_ingest_rejected"."direction" in ('in', 'out')),
	CONSTRAINT "attendance_ingest_rejected_method_valid" CHECK ("attendance_ingest_rejected"."verification_method" in ('device_verified', 'card', 'qr', 'manual')),
	CONSTRAINT "attendance_ingest_rejected_list_state_valid" CHECK ("attendance_ingest_rejected"."list_state" is null or "attendance_ingest_rejected"."list_state" in ('fresh', 'stale'))
);
--> statement-breakpoint
ALTER TABLE "attendance_ingest_rejected" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_ingest_rejected" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_ingest_rejected" ADD CONSTRAINT "attendance_ingest_rejected_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_ingest_rejected" ADD CONSTRAINT "attendance_ingest_rejected_device_fk" FOREIGN KEY ("tenant_id","project_id","device_id") REFERENCES "public"."attendance_devices"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_ingest_rejected_project_received_idx" ON "attendance_ingest_rejected" USING btree ("tenant_id","project_id","received_at");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_ingest_rejected" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_ingest_rejected"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_ingest_rejected"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_ingest_rejected"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_ingest_rejected"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "device_id", "device_seq", "payload_hash") ON "attendance_ingest_rejected" TO "pm_app";--> statement-breakpoint
GRANT INSERT ON "attendance_ingest_rejected" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("time_after_send") ON "attendance_ingest" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."record_attendance_event"(p_device_id uuid, p_device_seq bigint)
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
		i.skew_seconds, i.skew_flagged, i.time_after_send, i.list_state, i.quarantined, i.employer_inactive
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
		WHEN v_row.time_after_send THEN 'TIME_AFTER_SEND'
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
RESET ROLE;
