-- M04-5b: the manual look-ahead list (design live-progress-report.md §8.4).
-- Prerequisites: role pm_app. Rollback: drop the table.
CREATE TABLE "look_ahead_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"planned_start" date NOT NULL,
	"planned_finish" date NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"constraints" jsonb NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "look_ahead_item_dates" CHECK ("look_ahead_item"."planned_finish" >= "look_ahead_item"."planned_start"),
	CONSTRAINT "look_ahead_item_status" CHECK ("look_ahead_item"."status" in ('planned', 'done', 'dropped')),
	CONSTRAINT "look_ahead_item_constraints" CHECK (pg_column_size("look_ahead_item"."constraints") <= 4096)
);
--> statement-breakpoint
ALTER TABLE "look_ahead_item" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "look_ahead_item" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "look_ahead_item" ADD CONSTRAINT "look_ahead_item_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "look_ahead_item_start_idx" ON "look_ahead_item" USING btree ("tenant_id","project_id","planned_start");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "look_ahead_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("look_ahead_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "look_ahead_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("look_ahead_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "look_ahead_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- An item is changed or dropped, never removed; its activity does not change.
GRANT SELECT, INSERT ON "look_ahead_item" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("planned_start", "planned_finish", "status", "constraints", "row_version",
	"updated_at") ON "look_ahead_item" TO "pm_app";
