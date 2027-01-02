-- M04-5a: milestones and delay alerts (design live-progress-report.md §4, §8.4).
-- Prerequisites: role pm_app. Rollback: drop the three tables.

CREATE TABLE "milestone" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"stage_key" text,
	"planned_date" date NOT NULL,
	"forecast_date" date,
	"certified_date" date,
	"certified_by" uuid,
	"certified_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "milestone_kind" CHECK ("milestone"."kind" in ('contractual', 'payment', 'stage', 'handover')),
	CONSTRAINT "milestone_stage" CHECK ("milestone"."stage_key" in ('mobilisation', 'construction', 'testing_commissioning', 'authority_completion', 'handover')),
	CONSTRAINT "milestone_certified" CHECK (num_nulls("milestone"."certified_date", "milestone"."certified_by", "milestone"."certified_at") in (0, 3))
);
--> statement-breakpoint
CREATE TABLE "milestone_activity" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	CONSTRAINT "milestone_activity_pk" PRIMARY KEY("tenant_id","milestone_id","wbs_node_id")
);
--> statement-breakpoint
CREATE TABLE "progress_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"severity" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"responsible_org_id" uuid,
	"facts" jsonb NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"notified_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	"clear_streak" integer DEFAULT 0 NOT NULL,
	"last_clean_on" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "progress_alert_subject" CHECK ("progress_alert"."subject_type" in ('leaf', 'milestone', 'project')),
	CONSTRAINT "progress_alert_severity" CHECK ("progress_alert"."severity" in ('watch', 'at_risk', 'missed')),
	CONSTRAINT "progress_alert_state" CHECK ("progress_alert"."state" in ('open', 'cleared')),
	CONSTRAINT "progress_alert_facts" CHECK (pg_column_size("progress_alert"."facts") <= 1024)
);
--> statement-breakpoint
ALTER TABLE "milestone" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "milestone" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "milestone_activity" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "milestone_activity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_alert" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "progress_alert" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "milestone_scope_uq" ON "milestone" USING btree ("tenant_id","project_id","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "milestone_code_uq" ON "milestone" USING btree ("tenant_id","project_id","code");
--> statement-breakpoint
CREATE UNIQUE INDEX "milestone_handover_uq" ON "milestone" USING btree ("tenant_id","project_id") WHERE "milestone"."kind" = 'handover';
--> statement-breakpoint
ALTER TABLE "milestone_activity" ADD CONSTRAINT "milestone_activity_milestone_fk" FOREIGN KEY ("tenant_id","project_id","milestone_id") REFERENCES "public"."milestone"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "milestone_activity" ADD CONSTRAINT "milestone_activity_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "progress_alert" ADD CONSTRAINT "progress_alert_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "progress_alert_open_uq" ON "progress_alert" USING btree ("tenant_id","project_id","rule_key","subject_id") WHERE "progress_alert"."state" = 'open';
--> statement-breakpoint
CREATE INDEX "progress_alert_state_idx" ON "progress_alert" USING btree ("tenant_id","project_id","state");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "milestone" AS PERMISSIVE FOR ALL TO "pm_app" USING ("milestone"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "milestone"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("milestone"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "milestone"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "milestone_activity" AS PERMISSIVE FOR ALL TO "pm_app" USING ("milestone_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "milestone_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("milestone_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "milestone_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "progress_alert" AS PERMISSIVE FOR ALL TO "pm_app" USING ("progress_alert"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_alert"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("progress_alert"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "progress_alert"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
-- A milestone and an alert are changed, never removed; a link to an activity is replaced.
GRANT SELECT, INSERT ON "milestone", "progress_alert" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("name_en", "name_ar", "stage_key", "planned_date", "forecast_date", "certified_date",
	"certified_by", "certified_at", "row_version", "updated_at") ON "milestone" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("severity", "state", "responsible_org_id", "facts", "cleared_at", "clear_streak",
	"last_clean_on", "row_version", "notified_at") ON "progress_alert" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "milestone_activity" TO "pm_app";
