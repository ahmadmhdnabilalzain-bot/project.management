-- M04-3a part 4: the CSV import of a baseline programme and of its weekly curve. Needs P-BL3.
-- Forward only. Rollback: DROP TABLE baseline_week_point, baseline_import; DROP FUNCTION
-- progress_week_curve_rises; REVOKE the grants below.
CREATE TABLE "baseline_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'awaiting_file' NOT NULL,
	"attachment_id" uuid,
	"file_sha256" text,
	"report" jsonb,
	"baseline_id" uuid,
	"weight_set_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "baseline_import_kind" CHECK ("baseline_import"."kind" in ('programme', 'weekly')),
	CONSTRAINT "baseline_import_status" CHECK ("baseline_import"."status" in ('awaiting_file', 'valid', 'invalid', 'committed')),
	CONSTRAINT "baseline_import_hash" CHECK ("baseline_import"."file_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "baseline_import_report_size" CHECK (octet_length("baseline_import"."report"::text) <= 262144)
);
--> statement-breakpoint
ALTER TABLE "baseline_import" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_import" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "baseline_week_point" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"scope_node_id" uuid NOT NULL,
	"week_ending" date NOT NULL,
	"planned_ppm" integer NOT NULL,
	CONSTRAINT "baseline_week_point_pk" PRIMARY KEY("tenant_id","baseline_id","scope_node_id","week_ending"),
	CONSTRAINT "baseline_week_point_ppm" CHECK ("baseline_week_point"."planned_ppm" between 0 and 1000000),
	CONSTRAINT "baseline_week_point_date" CHECK ("baseline_week_point"."week_ending" between date '2000-01-01' and date '2099-12-31')
);
--> statement-breakpoint
ALTER TABLE "baseline_week_point" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_week_point" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_import" ADD CONSTRAINT "baseline_import_author_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_import" ADD CONSTRAINT "baseline_import_baseline_fk" FOREIGN KEY ("tenant_id","project_id","baseline_id") REFERENCES "public"."baseline_programme"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_week_point" ADD CONSTRAINT "baseline_week_point_baseline_fk" FOREIGN KEY ("tenant_id","project_id","baseline_id") REFERENCES "public"."baseline_programme"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_week_point" ADD CONSTRAINT "baseline_week_point_node_fk" FOREIGN KEY ("tenant_id","project_id","scope_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_import" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_week_point" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_week_point"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_week_point"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_week_point"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_week_point"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- The weekly curve of a locked baseline is frozen like its other points.
CREATE TRIGGER "baseline_week_point_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "baseline_week_point" FOR EACH ROW EXECUTE FUNCTION "progress_planned_point_frozen"();
--> statement-breakpoint
CREATE TRIGGER "baseline_week_point_no_truncate" BEFORE TRUNCATE ON "baseline_week_point" FOR EACH STATEMENT EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
-- A cumulative curve never falls, checked when the transaction commits.
CREATE FUNCTION "progress_week_curve_rises"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM public.progress_lock_baseline(NEW.baseline_id);
	IF EXISTS (
		SELECT 1 FROM (
			SELECT p.planned_ppm < lag(p.planned_ppm) OVER (ORDER BY p.week_ending) AS falls
			FROM public.baseline_week_point p
			WHERE p.tenant_id = NEW.tenant_id AND p.baseline_id = NEW.baseline_id
				AND p.scope_node_id = NEW.scope_node_id
		) points WHERE points.falls
	) THEN
		RAISE EXCEPTION 'weekly curve of node % falls', NEW.scope_node_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_planned_curve_falls';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "baseline_week_point_rises" AFTER INSERT OR UPDATE ON "baseline_week_point" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "progress_week_curve_rises"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "baseline_import" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "attachment_id", "file_sha256", "report", "baseline_id", "weight_set_id", "row_version")
	ON "baseline_import" TO "pm_app";
--> statement-breakpoint
-- A draft only: every trigger above refuses a locked baseline.
GRANT SELECT, INSERT, DELETE ON "baseline_week_point" TO "pm_app";
--> statement-breakpoint
GRANT INSERT ON "baseline_programme", "baseline_programme_item" TO "pm_app";
--> statement-breakpoint
GRANT INSERT ON "wbs_progress_config" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("progress_method", "uom", "total_quantity_milli", "planned_start", "planned_finish",
	"responsible_org_id", "discipline", "total_float_days")
	ON "wbs_progress_config" TO "pm_app";
