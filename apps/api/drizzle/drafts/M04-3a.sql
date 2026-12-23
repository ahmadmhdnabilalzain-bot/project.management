-- Forward only. Rollback: DROP TABLE baseline_programme_item; DROP TRIGGER
-- baseline_programme_calendar ON baseline_programme; DROP FUNCTION progress_baseline_needs_calendar;
-- ALTER TABLE baseline_programme DROP COLUMN weekend_days, DROP COLUMN days_off.
CREATE TABLE "baseline_programme_item" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"baseline_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"planned_start" date NOT NULL,
	"planned_finish" date NOT NULL,
	"planned_working_days" integer NOT NULL,
	"effort_milli_hours" bigint,
	"total_float_days" integer,
	"responsible_org_id" uuid,
	CONSTRAINT "baseline_programme_item_pk" PRIMARY KEY("tenant_id","baseline_id","wbs_node_id"),
	CONSTRAINT "baseline_programme_item_dates" CHECK ("baseline_programme_item"."planned_finish" >= "baseline_programme_item"."planned_start"),
	CONSTRAINT "baseline_programme_item_range" CHECK ("baseline_programme_item"."planned_start" >= date '2000-01-01' and "baseline_programme_item"."planned_finish" <= date '2099-12-31'),
	CONSTRAINT "baseline_programme_item_working_days" CHECK ("baseline_programme_item"."planned_working_days" >= 0),
	CONSTRAINT "baseline_programme_item_effort" CHECK ("baseline_programme_item"."effort_milli_hours" >= 0)
);
--> statement-breakpoint
ALTER TABLE "baseline_programme_item" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_programme_item" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_programme_item" ADD CONSTRAINT "baseline_programme_item_baseline_fk" FOREIGN KEY ("tenant_id","project_id","baseline_id") REFERENCES "public"."baseline_programme"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_programme_item" ADD CONSTRAINT "baseline_programme_item_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_programme_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_programme_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_programme_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_programme_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_programme_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- The items of a locked baseline are frozen like its curve points (M04-2b).
CREATE TRIGGER "baseline_programme_item_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "baseline_programme_item" FOR EACH ROW EXECUTE FUNCTION "progress_planned_point_frozen"();
--> statement-breakpoint
CREATE TRIGGER "baseline_programme_item_no_truncate" BEFORE TRUNCATE ON "baseline_programme_item" FOR EACH STATEMENT EXECUTE FUNCTION "progress_refuse_change"();
--> statement-breakpoint
-- The calendar a baseline is locked with, frozen with it: a calendar changed later serves the next
-- baseline, so the plan of this one never moves.
ALTER TABLE "baseline_programme" ADD COLUMN "weekend_days" smallint[];
--> statement-breakpoint
ALTER TABLE "baseline_programme" ADD COLUMN "days_off" date[];
--> statement-breakpoint
ALTER TABLE "baseline_programme" ADD CONSTRAINT "baseline_programme_calendar_pair" CHECK (("baseline_programme"."weekend_days" is null) = ("baseline_programme"."days_off" is null));
--> statement-breakpoint
ALTER TABLE "baseline_programme" ADD CONSTRAINT "baseline_programme_weekend" CHECK ("baseline_programme"."weekend_days" <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality("baseline_programme"."weekend_days") <= 6);
--> statement-breakpoint
ALTER TABLE "baseline_programme" ADD CONSTRAINT "baseline_programme_days_off" CHECK (array_position("baseline_programme"."days_off", null) is null and date '2000-01-01' <= all ("baseline_programme"."days_off") and date '2099-12-31' >= all ("baseline_programme"."days_off"));
--> statement-breakpoint
-- Programme dates are planned over working days, so they are never locked without the calendar.
CREATE FUNCTION "progress_baseline_needs_calendar"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- Waits for an item being written, so that the check below sees it.
	PERFORM public.progress_lock_baseline(NEW.id);
	IF EXISTS (SELECT 1 FROM public.baseline_programme_item i WHERE i.baseline_id = NEW.id) THEN
		RAISE EXCEPTION 'baseline % has programme items and no stored calendar', NEW.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'progress_baseline_calendar_missing';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "baseline_programme_calendar" BEFORE INSERT OR UPDATE ON "baseline_programme" FOR EACH ROW WHEN (NEW.locked_at IS NOT NULL AND NEW.days_off IS NULL) EXECUTE FUNCTION "progress_baseline_needs_calendar"();
--> statement-breakpoint
-- Read only: the import command of this slice grants the writes it needs when it exists.
GRANT SELECT ON "baseline_programme_item" TO "pm_app";
