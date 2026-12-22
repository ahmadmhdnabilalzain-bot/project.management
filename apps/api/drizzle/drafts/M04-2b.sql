-- M04-2a part 2: the locked baseline and its planned curves, and the grants the demo seed needs.
-- Forward only. Rollback: DROP TABLE planned_curve_override, baseline_programme; DROP FUNCTION
-- progress_baseline_frozen, progress_planned_point_frozen, progress_planned_curve_rises; revoke the
-- grants at the end of this file.
CREATE TABLE "baseline_programme" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version_no" integer NOT NULL,
	"weight_set_id" uuid NOT NULL,
	"programme_sha256" text,
	"locked_at" timestamp with time zone,
	"locked_by" uuid,
	CONSTRAINT "baseline_programme_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "baseline_programme_version_uq" UNIQUE("tenant_id","project_id","version_no"),
	CONSTRAINT "baseline_programme_kind" CHECK ("baseline_programme"."kind" in ('original', 'revised')),
	CONSTRAINT "baseline_programme_version" CHECK ("baseline_programme"."version_no" >= 1),
	CONSTRAINT "baseline_programme_lock" CHECK (("baseline_programme"."locked_at" is null) = ("baseline_programme"."locked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "baseline_programme" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_programme" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "planned_curve_override" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"point_date" date NOT NULL,
	"planned_ppm" integer NOT NULL,
	CONSTRAINT "planned_curve_override_pk" PRIMARY KEY("tenant_id","baseline_id","wbs_node_id","point_date"),
	CONSTRAINT "planned_curve_override_ppm" CHECK ("planned_curve_override"."planned_ppm" between 0 and 1000000)
);
--> statement-breakpoint
ALTER TABLE "planned_curve_override" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "planned_curve_override" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_programme" ADD CONSTRAINT "baseline_programme_weight_set_fk" FOREIGN KEY ("tenant_id","project_id","weight_set_id") REFERENCES "public"."progress_weight_set"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "planned_curve_override" ADD CONSTRAINT "planned_curve_override_baseline_fk" FOREIGN KEY ("tenant_id","project_id","baseline_id") REFERENCES "public"."baseline_programme"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "planned_curve_override" ADD CONSTRAINT "planned_curve_override_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "baseline_programme_one_original_uq" ON "baseline_programme" USING btree ("tenant_id","project_id") WHERE "baseline_programme"."kind" = 'original' and "baseline_programme"."locked_at" is not null;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_programme" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_programme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_programme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_programme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_programme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "planned_curve_override" AS PERMISSIVE FOR ALL TO "pm_app" USING ("planned_curve_override"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "planned_curve_override"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("planned_curve_override"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "planned_curve_override"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- A locked baseline is never changed or removed.
CREATE FUNCTION "progress_baseline_frozen"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.locked_at IS NOT NULL THEN
		RAISE EXCEPTION 'baseline % is locked', OLD.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_baseline_locked';
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "baseline_programme_frozen" BEFORE UPDATE OR DELETE ON "baseline_programme" FOR EACH ROW EXECUTE FUNCTION "progress_baseline_frozen"();
--> statement-breakpoint
-- Nor are its points: an update is checked against the old and the new baseline.
CREATE FUNCTION "progress_planned_point_frozen"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	baselines uuid[] := '{}';
BEGIN
	IF TG_OP <> 'INSERT' THEN
		baselines := baselines || OLD.baseline_id;
	END IF;
	IF TG_OP <> 'DELETE' THEN
		baselines := baselines || NEW.baseline_id;
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.baseline_programme b
		WHERE b.id = ANY (baselines) AND b.locked_at IS NOT NULL
	) THEN
		RAISE EXCEPTION 'baseline % is locked', baselines
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_baseline_locked';
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "planned_curve_override_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "planned_curve_override" FOR EACH ROW EXECUTE FUNCTION "progress_planned_point_frozen"();
--> statement-breakpoint
-- A cumulative curve never falls, checked when the transaction commits.
CREATE FUNCTION "progress_planned_curve_rises"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM (
			SELECT p.planned_ppm < lag(p.planned_ppm) OVER (ORDER BY p.point_date) AS falls
			FROM public.planned_curve_override p
			WHERE p.tenant_id = NEW.tenant_id AND p.baseline_id = NEW.baseline_id
				AND p.wbs_node_id = NEW.wbs_node_id
		) points WHERE points.falls
	) THEN
		RAISE EXCEPTION 'planned curve of node % falls', NEW.wbs_node_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_planned_curve_falls';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "planned_curve_override_rises" AFTER INSERT OR UPDATE ON "planned_curve_override" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "progress_planned_curve_rises"();
--> statement-breakpoint
-- The demo seed writes configuration, weights and the baseline as the runtime role; the baseline
-- import (M04-3a) uses the same grants. Triggers keep active sets and locked baselines frozen.
GRANT SELECT, INSERT ON "baseline_programme", "planned_curve_override" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("locked_at", "locked_by") ON "baseline_programme" TO "pm_app";
--> statement-breakpoint
GRANT INSERT ON "wbs_progress_config", "progress_method_step", "progress_weight_set", "progress_weight" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "activated_by", "activated_at") ON "progress_weight_set" TO "pm_app";
