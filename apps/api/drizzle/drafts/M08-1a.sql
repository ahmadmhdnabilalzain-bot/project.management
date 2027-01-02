-- M08-1a: permits to work (design 04-hse-core §2.2). Generated from schema/permits.ts, then the
-- forced RLS, the guards and the grants. Restore: before any permit is submitted, drop the eight
-- tables and the function below; after one is, restore the pre-migration backup.
CREATE TABLE "project_hse_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid,
	"limit_key" text NOT NULL,
	"value" numeric(10, 3) NOT NULL,
	"source_note" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_hse_limits_key_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","project_id","limit_key","owner_org_id"),
	CONSTRAINT "project_hse_limits_key_valid" CHECK ("project_hse_limits"."limit_key" in ('gas.oxygen.min', 'gas.oxygen.max', 'gas.flammable.max', 'gas.hydrogen_sulphide.max', 'gas.carbon_monoxide.max', 'gas.max_age_minutes'))
);
--> statement-breakpoint
ALTER TABLE "project_hse_limits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"run_no" integer NOT NULL,
	"phase" text NOT NULL,
	"check_key" text NOT NULL,
	"passed" boolean NOT NULL,
	"detail" text NOT NULL,
	"type_version" integer NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ptw_checks_run_uq" UNIQUE("tenant_id","permit_id","run_no","check_key")
);
--> statement-breakpoint
ALTER TABLE "ptw_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_conflict_acks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"conflicting_permit_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"acknowledged_by" uuid NOT NULL,
	"acknowledged_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ptw_conflict_acks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_permits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"type_key" text NOT NULL,
	"type_version" integer NOT NULL,
	"location_node_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"description" text NOT NULL,
	"lang" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"holder_user_id" uuid,
	"issuer_user_id" uuid,
	"authoriser_user_id" uuid,
	"files" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"team_roles" text[] DEFAULT '{}' NOT NULL,
	"induction_attested" boolean DEFAULT false NOT NULL,
	"rejected_reason" text,
	"suspended_reason" text,
	"suspended_by" uuid,
	"suspended_org_id" uuid,
	"suspended_at" timestamp with time zone,
	"stop_stands" boolean DEFAULT false NOT NULL,
	"renewal_requested_to" timestamp with time zone,
	"renewal_requested_by" uuid,
	"renewal_requested_at" timestamp with time zone,
	"handback_note" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"workflow_instance_id" uuid,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ptw_permits_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "ptw_permits_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "ptw_permits_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "ptw_permits_type_valid" CHECK ("ptw_permits"."type_key" in ('hot_works', 'confined_space', 'work_at_height', 'deep_excavation', 'lifting', 'live_electrical')),
	CONSTRAINT "ptw_permits_status_valid" CHECK ("ptw_permits"."status" in ('requested', 'pending_checks', 'rejected', 'issued', 'authorised', 'active', 'suspended', 'expired', 'closed')),
	CONSTRAINT "ptw_permits_lang_valid" CHECK ("ptw_permits"."lang" in ('en', 'ar')),
	CONSTRAINT "ptw_permits_window_ordered" CHECK ("ptw_permits"."valid_to" > "ptw_permits"."valid_from"),
	CONSTRAINT "ptw_permits_issuer_is_not_holder" CHECK ("ptw_permits"."issuer_user_id" is null or ("ptw_permits"."issuer_user_id" is distinct from "ptw_permits"."holder_user_id" and "ptw_permits"."issuer_user_id" <> "ptw_permits"."created_by")),
	CONSTRAINT "ptw_permits_authoriser_is_third" CHECK ("ptw_permits"."authoriser_user_id" is null or ("ptw_permits"."authoriser_user_id" is distinct from "ptw_permits"."holder_user_id" and "ptw_permits"."authoriser_user_id" is distinct from "ptw_permits"."issuer_user_id" and "ptw_permits"."authoriser_user_id" <> "ptw_permits"."created_by")),
	CONSTRAINT "ptw_permits_standing_is_suspended" CHECK (not "ptw_permits"."stop_stands" or "ptw_permits"."status" = 'suspended'),
	CONSTRAINT "ptw_permits_suspension_whole" CHECK (num_nonnulls("ptw_permits"."suspended_reason", "ptw_permits"."suspended_by", "ptw_permits"."suspended_org_id", "ptw_permits"."suspended_at") in (0, 4)),
	CONSTRAINT "ptw_permits_renewal_request_whole" CHECK (num_nonnulls("ptw_permits"."renewal_requested_to", "ptw_permits"."renewal_requested_by", "ptw_permits"."renewal_requested_at") in (0, 3)),
	CONSTRAINT "ptw_permits_closed_has_record" CHECK (("ptw_permits"."status" = 'closed') = (num_nonnulls("ptw_permits"."handback_note", "ptw_permits"."closed_by", "ptw_permits"."closed_at") = 3))
);
--> statement-breakpoint
ALTER TABLE "ptw_permits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" numeric(10, 3),
	"instrument_ref" text,
	"within_limit" boolean NOT NULL,
	"taken_by" uuid NOT NULL,
	"taken_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ptw_readings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_renewals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"renewal_date" date NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone NOT NULL,
	"requested_by" uuid NOT NULL,
	"renewed_by" uuid NOT NULL,
	"renewed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ptw_renewals_day_uq" UNIQUE("tenant_id","permit_id","renewal_date"),
	CONSTRAINT "ptw_renewals_window_ordered" CHECK ("ptw_renewals"."valid_to" > "ptw_renewals"."period_start"),
	CONSTRAINT "ptw_renewals_second_person" CHECK ("ptw_renewals"."requested_by" <> "ptw_renewals"."renewed_by")
);
--> statement-breakpoint
ALTER TABLE "ptw_renewals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "ptw_status_history_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"from_status" text,
	"to_status" text NOT NULL,
	"cause" text NOT NULL,
	"by_user" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "ptw_status_history_cause_valid" CHECK ("ptw_status_history"."cause" in ('user', 'expiry')),
	CONSTRAINT "ptw_status_history_actor" CHECK (("ptw_status_history"."cause" = 'user') = ("ptw_status_history"."by_user" is not null))
);
--> statement-breakpoint
ALTER TABLE "ptw_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ptw_team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"permit_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"worker_id" uuid,
	"user_id" uuid,
	"employer_org_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "ptw_team_members_one_person" CHECK (num_nonnulls("ptw_team_members"."worker_id", "ptw_team_members"."user_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "ptw_team_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_hse_limits" ADD CONSTRAINT "project_hse_limits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_hse_limits" ADD CONSTRAINT "project_hse_limits_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_hse_limits" ADD CONSTRAINT "project_hse_limits_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_checks" ADD CONSTRAINT "ptw_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_checks" ADD CONSTRAINT "ptw_checks_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_conflict_acks" ADD CONSTRAINT "ptw_conflict_acks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_conflict_acks" ADD CONSTRAINT "ptw_conflict_acks_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_holder_fk" FOREIGN KEY ("tenant_id","holder_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_issuer_fk" FOREIGN KEY ("tenant_id","issuer_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_permits" ADD CONSTRAINT "ptw_permits_authoriser_fk" FOREIGN KEY ("tenant_id","authoriser_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_readings" ADD CONSTRAINT "ptw_readings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_readings" ADD CONSTRAINT "ptw_readings_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_renewals" ADD CONSTRAINT "ptw_renewals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_renewals" ADD CONSTRAINT "ptw_renewals_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_status_history" ADD CONSTRAINT "ptw_status_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_status_history" ADD CONSTRAINT "ptw_status_history_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_team_members" ADD CONSTRAINT "ptw_team_members_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_team_members" ADD CONSTRAINT "ptw_team_members_permit_fk" FOREIGN KEY ("tenant_id","project_id","permit_id","owner_org_id") REFERENCES "public"."ptw_permits"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ptw_team_members" ADD CONSTRAINT "ptw_team_members_employer_fk" FOREIGN KEY ("tenant_id","employer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ptw_permits_list_idx" ON "ptw_permits" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "ptw_permits_place_idx" ON "ptw_permits" USING btree ("tenant_id","project_id","location_node_id","status");--> statement-breakpoint
CREATE INDEX "ptw_permits_wbs_idx" ON "ptw_permits" USING btree ("tenant_id","project_id","wbs_node_id");--> statement-breakpoint
CREATE INDEX "ptw_permits_end_idx" ON "ptw_permits" USING btree ("valid_to","id") WHERE status not in ('expired', 'closed');--> statement-breakpoint
CREATE INDEX "ptw_readings_permit_idx" ON "ptw_readings" USING btree ("tenant_id","permit_id","taken_at");--> statement-breakpoint
CREATE INDEX "ptw_status_history_permit_idx" ON "ptw_status_history" USING btree ("tenant_id","permit_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "ptw_team_members_worker_uq" ON "ptw_team_members" USING btree ("tenant_id","permit_id","worker_id","role") WHERE worker_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "ptw_team_members_user_uq" ON "ptw_team_members" USING btree ("tenant_id","permit_id","user_id","role") WHERE user_id is not null;--> statement-breakpoint
CREATE INDEX "ptw_team_members_permit_idx" ON "ptw_team_members" USING btree ("tenant_id","permit_id");--> statement-breakpoint
CREATE INDEX "ptw_conflict_acks_permit_idx" ON "ptw_conflict_acks" USING btree ("tenant_id","permit_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "project_hse_limits" AS PERMISSIVE FOR ALL TO "pm_app" USING ("project_hse_limits"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_hse_limits"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("project_hse_limits"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_hse_limits"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_checks" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_checks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_checks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_conflict_acks" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_conflict_acks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_conflict_acks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_conflict_acks"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_conflict_acks"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ptw_expiry_for_tick" ON "ptw_permits" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("ptw_permits"."status" not in ('expired', 'closed'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_permits" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_permits"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_permits"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_permits"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_permits"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_readings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_readings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_readings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_readings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_readings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_renewals" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_renewals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_renewals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_renewals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_renewals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_status_history" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_status_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_status_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_status_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_status_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ptw_team_members" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ptw_team_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_team_members"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ptw_team_members"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ptw_team_members"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "ptw_team_members" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ptw_team_members"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("ptw_team_members"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "ptw_permits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_team_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_readings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_checks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_renewals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_conflict_acks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ptw_status_history" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_hse_limits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A permit cannot be used after it ended, whoever writes the row. Past its end the only change is
-- to `expired`, with the window as it was (a standing stop may stay where it is until it is
-- lifted); it is not made active past its end; an expired or closed permit does not change again. `clock_timestamp`, so a wait on a lock does not carry a change past
-- the end.
CREATE FUNCTION "ptw_permit_ends"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.status IN ('expired', 'closed') THEN
		RAISE EXCEPTION 'a permit that ended cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.valid_to <= clock_timestamp()
		AND (NEW.valid_to <> OLD.valid_to
			OR (NEW.status <> 'expired' AND NOT (OLD.stop_stands AND NEW.status = 'suspended'))) THEN
		RAISE EXCEPTION 'a permit past its end can only expire' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.status = 'active' AND NEW.valid_to <= clock_timestamp() THEN
		RAISE EXCEPTION 'a permit past its end cannot be active' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ptw_permits_ends" BEFORE UPDATE ON "ptw_permits"
	FOR EACH ROW EXECUTE FUNCTION "ptw_permit_ends"();
--> statement-breakpoint
-- Who lifts a stop (leader's ruling on M08), also when the service is bypassed: the company that
-- stopped the work, or a consultant when the stop is a contractor's or its company is no longer
-- active. A contractor never lifts the stop of a consultant or of the client side. A stop is in
-- the name of the company that writes it; only the client side or a consultant takes over a
-- contractor's. A stopped permit is not closed. A standing stop (`stop_stands`) is also not ended
-- by expiring the permit, and its permit keeps its place and its window.
CREATE FUNCTION "ptw_permit_stop_lifts"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	acting uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
	IF NEW.status = 'suspended' AND OLD.status <> 'suspended' THEN
		IF NEW.suspended_org_id IS DISTINCT FROM acting THEN
			RAISE EXCEPTION 'a stop is in the name of its company' USING ERRCODE = 'check_violation';
		END IF;
	ELSIF OLD.status = 'suspended' AND NEW.status = 'suspended' THEN
		IF NEW.suspended_org_id IS DISTINCT FROM OLD.suspended_org_id AND NOT (
			NEW.suspended_org_id IS NOT DISTINCT FROM acting
			AND EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = OLD.tenant_id AND p.project_id = OLD.project_id
					AND p.organisation_id = acting AND p.status = 'active'
					AND p.party_class IN ('developer', 'consultant')
			)
			AND NOT EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = OLD.tenant_id AND p.project_id = OLD.project_id
					AND p.organisation_id = OLD.suspended_org_id AND p.status = 'active'
					AND p.party_class IN ('developer', 'consultant')
			)
		) THEN
			RAISE EXCEPTION 'a stop changes its company only to a stronger side' USING ERRCODE = 'check_violation';
		END IF;
	ELSIF OLD.status = 'suspended' AND NEW.status = 'closed' THEN
		RAISE EXCEPTION 'a stopped permit is not closed' USING ERRCODE = 'check_violation';
	ELSIF OLD.status = 'suspended' AND (NEW.status <> 'expired' OR OLD.stop_stands) THEN
		IF acting IS DISTINCT FROM OLD.suspended_org_id AND NOT (
			EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = OLD.tenant_id AND p.project_id = OLD.project_id
					AND p.organisation_id = acting AND p.status = 'active'
					AND p.party_class = 'consultant'
			)
			AND NOT EXISTS (
				SELECT 1 FROM public.participants p
				WHERE p.tenant_id = OLD.tenant_id AND p.project_id = OLD.project_id
					AND p.organisation_id = OLD.suspended_org_id AND p.status = 'active'
					AND p.party_class IN ('developer', 'consultant')
			)
		) THEN
			RAISE EXCEPTION 'this company does not lift that stop' USING ERRCODE = 'check_violation';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ptw_permits_stop_lifts" BEFORE UPDATE ON "ptw_permits"
	FOR EACH ROW EXECUTE FUNCTION "ptw_permit_stop_lifts"();
--> statement-breakpoint
-- Marks a stop of the client side or a consultant, by any appointment the company has held; the
-- mark is the database's own, so no writer can clear it while the permit stays suspended. A
-- standing permit keeps its place, its window and its kind.
CREATE FUNCTION "ptw_permit_stop_marks"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'UPDATE' AND OLD.stop_stands AND (NEW.location_node_id <> OLD.location_node_id
		OR NEW.valid_from <> OLD.valid_from OR NEW.valid_to <> OLD.valid_to) THEN
		RAISE EXCEPTION 'a stopped permit is not moved' USING ERRCODE = 'check_violation';
	END IF;
	NEW.stop_stands := NEW.status = 'suspended' AND EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = NEW.tenant_id AND p.project_id = NEW.project_id
			AND p.organisation_id = NEW.suspended_org_id
			AND p.party_class IN ('developer', 'consultant')
	);
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ptw_permits_stop_marks" BEFORE INSERT OR UPDATE ON "ptw_permits"
	FOR EACH ROW EXECUTE FUNCTION "ptw_permit_stop_marks"();
--> statement-breakpoint
-- While a stop of the client side or a consultant stands, no other permit of its type is sent or
-- goes to work in an overlapping place, whoever holds it (leader's ruling on M08). Lifting such a
-- stop is not held back by another one, or two stops could never be lifted.
CREATE FUNCTION "ptw_permit_stop_holds"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	here text;
BEGIN
	IF NEW.status NOT IN ('pending_checks', 'active') THEN
		RETURN NEW;
	END IF;
	IF TG_OP = 'UPDATE' THEN
		IF OLD.status = NEW.status THEN
			RETURN NEW;
		END IF;
		IF OLD.stop_stands THEN
			RETURN NEW;
		END IF;
	END IF;
	SELECT rtrim(l.path, '/') || '/' INTO here FROM public.location_nodes l
		WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.location_node_id;
	IF EXISTS (
		SELECT 1 FROM public.ptw_permits s
		JOIN public.location_nodes l ON l.tenant_id = s.tenant_id AND l.id = s.location_node_id
		WHERE s.tenant_id = NEW.tenant_id AND s.project_id = NEW.project_id AND s.id <> NEW.id
			AND s.type_key = NEW.type_key AND s.stop_stands
			AND (starts_with(here, rtrim(l.path, '/') || '/') OR starts_with(rtrim(l.path, '/') || '/', here))
	) THEN
		RAISE EXCEPTION 'work of this kind is stopped at this place' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ptw_permits_stop_holds" BEFORE INSERT OR UPDATE OF "status" ON "ptw_permits"
	FOR EACH ROW EXECUTE FUNCTION "ptw_permit_stop_holds"();
--> statement-breakpoint
CREATE TRIGGER "ptw_permits_bump_row_version" BEFORE UPDATE ON "ptw_permits"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "ptw_permits" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("location_node_id", "wbs_node_id", "description", "lang", "valid_from", "valid_to", "status", "holder_user_id", "issuer_user_id", "authoriser_user_id", "files", "team_roles", "induction_attested", "rejected_reason", "suspended_reason", "suspended_by", "suspended_org_id", "suspended_at", "renewal_requested_to", "renewal_requested_by", "renewal_requested_at", "handback_note", "closed_by", "closed_at", "workflow_instance_id", "updated_by", "updated_at", "row_version") ON "ptw_permits" TO "pm_app";
--> statement-breakpoint
-- The expiry sweep reads ids and the end, never what the permit says.
GRANT SELECT ("id", "tenant_id", "project_id", "owner_org_id", "status", "valid_to", "stop_stands") ON "ptw_permits" TO "pm_timer";
--> statement-breakpoint
-- The team list is replaced as a whole.
GRANT SELECT, INSERT, DELETE ON "ptw_team_members" TO "pm_app";
--> statement-breakpoint
-- Readings, check results, renewals, acknowledgements and history are append only.
GRANT SELECT, INSERT ON "ptw_readings", "ptw_checks", "ptw_renewals", "ptw_conflict_acks", "ptw_status_history" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "project_hse_limits" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("value", "source_note", "set_by", "set_at") ON "project_hse_limits" TO "pm_app";
