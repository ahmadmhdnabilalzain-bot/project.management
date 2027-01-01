-- M04-3a part 5: submit, no-objection, lock and receipt of a baseline. Needs P-BL3 and P-BL4.
-- Forward only. Rollback: DROP TABLE baseline_decision, progress_baseline_settings; DROP FUNCTION
-- progress_baseline_not_maker; ALTER TABLE baseline_programme DROP COLUMN reason; ALTER TABLE
-- planned_curve_override DROP CONSTRAINT planned_curve_override_date; REVOKE the grants below.
ALTER TABLE "baseline_programme" ADD COLUMN "reason" text;
--> statement-breakpoint
-- NOT VALID: rows written before stay, `infinity` among them; no new one is stored.
ALTER TABLE "planned_curve_override" ADD CONSTRAINT "planned_curve_override_date" CHECK ("planned_curve_override"."point_date" between date '2000-01-01' and date '2099-12-31') NOT VALID;
--> statement-breakpoint
CREATE TABLE "progress_baseline_settings" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"approval_mode" text DEFAULT 'approve' NOT NULL,
	"approver_party_type" text DEFAULT 'lead_consultant' NOT NULL,
	CONSTRAINT "progress_baseline_settings_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "progress_baseline_settings_mode" CHECK ("progress_baseline_settings"."approval_mode" in ('approve', 'acknowledge'))
);
--> statement-breakpoint
ALTER TABLE "progress_baseline_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_baseline_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "baseline_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_by_org_id" uuid NOT NULL,
	"comment" text,
	"programme_sha256" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "baseline_decision_kind" CHECK ("baseline_decision"."decision" in ('submitted', 'no_objection', 'returned', 'acknowledged')),
	CONSTRAINT "baseline_decision_comment" CHECK (char_length("baseline_decision"."comment") <= 500),
	CONSTRAINT "baseline_decision_hash" CHECK ("baseline_decision"."programme_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "baseline_decision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_decision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_baseline_settings" ADD CONSTRAINT "progress_baseline_settings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_decision" ADD CONSTRAINT "baseline_decision_baseline_fk" FOREIGN KEY ("tenant_id","project_id","baseline_id") REFERENCES "public"."baseline_programme"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_decision" ADD CONSTRAINT "baseline_decision_author_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "baseline_decision_baseline_idx" ON "baseline_decision" USING btree ("tenant_id","baseline_id","decided_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "baseline_decision_one_receipt_uq" ON "baseline_decision" USING btree ("tenant_id","baseline_id","decided_by_org_id") WHERE "baseline_decision"."decision" = 'acknowledged';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_baseline_settings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_baseline_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_baseline_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_baseline_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_baseline_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_decision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE TRIGGER "baseline_decision_append_only" BEFORE UPDATE OR DELETE ON "baseline_decision" FOR EACH ROW EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "baseline_decision_no_truncate" BEFORE TRUNCATE ON "baseline_decision" FOR EACH STATEMENT EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
-- The company that submits a programme never answers it.
CREATE FUNCTION "progress_baseline_not_maker"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.baseline_decision d
		WHERE d.tenant_id = NEW.tenant_id AND d.baseline_id = NEW.baseline_id
			AND d.decision = 'submitted'
			AND (d.decided_by = NEW.decided_by OR d.decided_by_org_id = NEW.decided_by_org_id)
	) THEN
		RAISE EXCEPTION 'the submitting company may not answer baseline %', NEW.baseline_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_baseline_not_maker';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "baseline_decision_maker_checker" BEFORE INSERT ON "baseline_decision" FOR EACH ROW WHEN (NEW.decision in ('no_objection', 'returned')) EXECUTE FUNCTION "progress_baseline_not_maker"();
--> statement-breakpoint
-- The settings are read only: who may change them is not decided yet.
GRANT SELECT ON "progress_baseline_settings" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "baseline_decision" TO "pm_app";
--> statement-breakpoint
-- A draft only: the trigger baseline_programme_frozen refuses a locked one.
GRANT UPDATE ("kind", "weight_set_id", "programme_sha256", "locked_at", "locked_by", "weekend_days", "days_off", "reason")
	ON "baseline_programme" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("planned_working_days") ON "baseline_programme_item" TO "pm_app";
