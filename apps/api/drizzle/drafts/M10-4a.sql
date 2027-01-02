-- M10-4a: a terminal's file is imported by one person and approved by another.
-- Rollback: forward-fix only once events were imported. Before that: drop the four tables,
-- pm_grants.decide_attendance_import and attendance_ingest.import_id (with it the changed check
-- attendance_ingest_seq_positive, restored as `device_seq >= 1`), restore
-- record_attendance_event from 0072 and the check attendance_event_reason_valid, and revoke the
-- definer's new column grants, and drop the policy attendance_definer_hold with its grant.
CREATE TABLE "attendance_column_mapping" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"mapping" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_column_mapping_device_uq" UNIQUE("tenant_id","project_id","device_id","id")
);
--> statement-breakpoint
ALTER TABLE "attendance_column_mapping" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attendance_device_worker_map" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"external_person_id" text NOT NULL,
	"worker_id" uuid NOT NULL,
	"mapped_by" uuid NOT NULL,
	"mapped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_device_worker_map_person_uq" UNIQUE("tenant_id","device_id","external_person_id")
);
--> statement-breakpoint
ALTER TABLE "attendance_device_worker_map" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attendance_import_record" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"record_number" bigint NOT NULL,
	"row_no" bigint GENERATED ALWAYS AS IDENTITY (sequence name "attendance_import_record_row_no_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "attendance_import_record_pk" PRIMARY KEY("tenant_id","device_id","record_number")
);
--> statement-breakpoint
ALTER TABLE "attendance_import_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attendance_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"column_mapping_id" uuid NOT NULL,
	"file_hash" text NOT NULL,
	"row_count" integer NOT NULL,
	"unknown_people" integer NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'pending_cosign' NOT NULL,
	"cosigned_by" uuid,
	"cosigned_at" timestamp with time zone,
	CONSTRAINT "attendance_import_device_uq" UNIQUE("tenant_id","project_id","device_id","id"),
	CONSTRAINT "attendance_import_status_valid" CHECK ("attendance_import"."status" in ('pending_cosign', 'approved', 'rejected')),
	CONSTRAINT "attendance_import_file_hash_valid" CHECK ("attendance_import"."file_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "attendance_import_rows_positive" CHECK ("attendance_import"."row_count" >= 1),
	CONSTRAINT "attendance_import_decided_together" CHECK (case when "attendance_import"."status" = 'pending_cosign' then num_nonnulls("attendance_import"."cosigned_by", "attendance_import"."cosigned_at") = 0 else num_nulls("attendance_import"."cosigned_by", "attendance_import"."cosigned_at") = 0 end),
	CONSTRAINT "attendance_import_second_person" CHECK ("attendance_import"."cosigned_by" is distinct from "attendance_import"."uploaded_by")
);
--> statement-breakpoint
ALTER TABLE "attendance_import" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_event" DROP CONSTRAINT "attendance_event_reason_valid";--> statement-breakpoint
ALTER TABLE "attendance_ingest" DROP CONSTRAINT "attendance_ingest_seq_positive";--> statement-breakpoint
ALTER TABLE "attendance_ingest" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_column_mapping" ADD CONSTRAINT "attendance_column_mapping_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_column_mapping" ADD CONSTRAINT "attendance_column_mapping_device_fk" FOREIGN KEY ("tenant_id","project_id","device_id") REFERENCES "public"."attendance_devices"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_device_worker_map" ADD CONSTRAINT "attendance_device_worker_map_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_device_worker_map" ADD CONSTRAINT "attendance_device_worker_map_device_fk" FOREIGN KEY ("tenant_id","project_id","device_id") REFERENCES "public"."attendance_devices"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_import_record" ADD CONSTRAINT "attendance_import_record_import_fk" FOREIGN KEY ("tenant_id","project_id","device_id","import_id") REFERENCES "public"."attendance_import"("tenant_id","project_id","device_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_import" ADD CONSTRAINT "attendance_import_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_import" ADD CONSTRAINT "attendance_import_mapping_fk" FOREIGN KEY ("tenant_id","project_id","device_id","column_mapping_id") REFERENCES "public"."attendance_column_mapping"("tenant_id","project_id","device_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_import" ADD CONSTRAINT "attendance_import_uploader_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_column_mapping_latest_idx" ON "attendance_column_mapping" USING btree ("tenant_id","device_id","created_at");--> statement-breakpoint
CREATE INDEX "attendance_import_record_import_idx" ON "attendance_import_record" USING btree ("tenant_id","import_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_import_file_uq" ON "attendance_import" USING btree ("tenant_id","device_id","file_hash") WHERE "attendance_import"."status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "attendance_import_queue_idx" ON "attendance_import" USING btree ("tenant_id","project_id","owner_org_id","uploaded_at","id");--> statement-breakpoint
CREATE INDEX "attendance_ingest_import_idx" ON "attendance_ingest" USING btree ("tenant_id","import_id") WHERE "attendance_ingest"."import_id" is not null;--> statement-breakpoint
ALTER TABLE "attendance_event" ADD CONSTRAINT "attendance_event_reason_valid" CHECK ("attendance_event"."unverified_reason" in ('WORKER_UNMAPPED', 'WORKER_NOT_DEPLOYED', 'MANUAL_PENDING_COSIGN', 'IMPORT_PENDING_COSIGN', 'IMPORT_REJECTED', 'LIST_STALE', 'LATE_FROM_REVOKED_DEVICE', 'CLOCK_SKEW', 'TIME_AFTER_SEND', 'SEQ_GAP', 'EMPLOYER_INACTIVE'));--> statement-breakpoint
ALTER TABLE "attendance_ingest" ADD CONSTRAINT "attendance_ingest_seq_positive" CHECK (case when "attendance_ingest"."import_id" is null then "attendance_ingest"."device_seq" >= 1 else "attendance_ingest"."device_seq" <= -1 end);--> statement-breakpoint
CREATE POLICY "attendance_definer_decide" ON "attendance_event" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_event"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_event"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_column_mapping" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_column_mapping"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_column_mapping"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_column_mapping"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_column_mapping"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "attendance_column_mapping" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_column_mapping"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("attendance_column_mapping"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_device_worker_map" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_device_worker_map"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_device_worker_map"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_device_worker_map"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_device_worker_map"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "attendance_device_worker_map" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_device_worker_map"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("attendance_device_worker_map"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_import_record" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_import_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_import_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "attendance_import_record" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_import_record"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("attendance_import_record"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "attendance_import_record" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_import_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_release" ON "attendance_import_record" AS PERMISSIVE FOR DELETE TO "pm_grant_definer" USING ("attendance_import_record"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import_record"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attendance_import" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attendance_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "attendance_import" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("attendance_import"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("attendance_import"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_read" ON "attendance_import" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("attendance_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "attendance_definer_decide" ON "attendance_import" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("attendance_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attendance_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "attendance_column_mapping" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_device_worker_map" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_import" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_import_record" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "attendance_column_mapping" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "attendance_device_worker_map" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "attendance_import" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("unknown_people") ON "attendance_import" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "attendance_import_record" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "import_id") ON "attendance_import_record" TO "pm_grant_definer";--> statement-breakpoint
GRANT DELETE ON "attendance_import_record" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "device_id", "owner_org_id", "status", "uploaded_by") ON "attendance_import" TO "pm_grant_definer";--> statement-breakpoint
GRANT UPDATE ("status", "cosigned_by", "cosigned_at") ON "attendance_import" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("import_id") ON "attendance_ingest" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "unverified_reason") ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
GRANT UPDATE ("verification", "unverified_reason") ON "attendance_event" TO "pm_grant_definer";--> statement-breakpoint
GRANT SELECT ("status") ON "attendance_devices" TO "pm_grant_definer";--> statement-breakpoint
ALTER TABLE "attendance_devices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- FOR SHARE asks for an update right and an update policy. The check refuses every written row, so
-- the function locks a device and changes none.
CREATE POLICY "attendance_definer_hold" ON "attendance_devices" AS PERMISSIVE FOR UPDATE TO "pm_grant_definer" USING ("attendance_devices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attendance_devices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (false);--> statement-breakpoint
GRANT UPDATE ("row_version") ON "attendance_devices" TO "pm_grant_definer";--> statement-breakpoint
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
		i.skew_seconds, i.skew_flagged, i.time_after_send, i.list_state, i.quarantined, i.employer_inactive,
		i.import_id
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
		-- A file is nobody's device: none of the checks below says anything about it.
		WHEN v_row.import_id IS NOT NULL THEN 'IMPORT_PENDING_COSIGN'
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
CREATE FUNCTION "pm_grants"."decide_attendance_import"(p_import_id uuid, p_decision text, p_user uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_import record;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'decide_attendance_import needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF p_decision NOT IN ('approved', 'rejected') THEN
		RAISE EXCEPTION 'decide_attendance_import: unknown decision' USING ERRCODE = '22023';
	END IF;
	-- Two decisions at once wait here; the second finds nothing pending.
	SELECT i.device_id, i.uploaded_by INTO v_import FROM public.attendance_import i
	WHERE i.tenant_id = v_tenant AND i.project_id = v_project AND i.id = p_import_id
		AND i.owner_org_id = v_caller AND i.status = 'pending_cosign'
	FOR UPDATE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'no file of your company waits under this id' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_import_not_waiting';
	END IF;
	IF v_import.uploaded_by = p_user THEN
		RAISE EXCEPTION 'nobody approves the file they uploaded' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_import_second_person';
	END IF;
	-- Approval counts the rows as the gate's, so the gate must still be trusted. A refusal is
	-- always allowed.
	-- The gate is held while it is judged: a suspension or a revocation at the same moment waits,
	-- or is seen here.
	IF p_decision = 'approved' THEN
		PERFORM 1 FROM public.attendance_devices d
		WHERE d.tenant_id = v_tenant AND d.project_id = v_project AND d.id = v_import.device_id
			AND d.status = 'active'
		FOR SHARE;
		IF NOT FOUND THEN
			RAISE EXCEPTION 'a file is approved only while its device is active' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_import_device_not_active';
		END IF;
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.memberships m
		WHERE m.tenant_id = v_tenant AND m.user_id = p_user AND m.organisation_id = v_caller
			AND m.status = 'active' AND m.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'a member of the device owner decides' USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_import_outsider';
	END IF;
	UPDATE public.attendance_import SET status = p_decision, cosigned_by = p_user, cosigned_at = now()
	WHERE tenant_id = v_tenant AND project_id = v_project AND id = p_import_id;
	-- Approval counts only the rows that waited for it: an unknown person stays unknown. A refusal
	-- marks every row of the file.
	UPDATE public.attendance_event e SET
		verification = CASE p_decision WHEN 'approved' THEN 'verified' ELSE 'unverified' END,
		unverified_reason = CASE p_decision WHEN 'approved' THEN NULL ELSE 'IMPORT_REJECTED' END
	FROM public.attendance_ingest g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.import_id = p_import_id
		AND e.tenant_id = g.tenant_id AND e.project_id = g.project_id
		AND e.device_id = g.device_id AND e.device_seq = g.device_seq
		AND (p_decision = 'rejected' OR e.unverified_reason = 'IMPORT_PENDING_COSIGN');
	-- A refused file gives its record numbers back, so that a corrected file can be imported.
	IF p_decision = 'rejected' THEN
		DELETE FROM public.attendance_import_record r
		WHERE r.tenant_id = v_tenant AND r.project_id = v_project AND r.import_id = p_import_id;
	END IF;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."decide_attendance_import"(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."decide_attendance_import"(uuid, text, uuid) TO "pm_app", "pm_migrator";--> statement-breakpoint
RESET ROLE;
