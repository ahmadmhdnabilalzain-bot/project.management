-- Forward only. Rollback: DROP TABLE baseline_programme_item.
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
-- Read only: the import command of this slice grants the writes it needs when it exists.
GRANT SELECT ON "baseline_programme_item" TO "pm_app";
