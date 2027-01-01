-- The programme written in the app (design docs/design/programme.md §4). All tables class WSH.
-- Forward only. Rollback: DROP TABLE programme_link, programme_activity, programme, calendar;
-- `calendar` is the table of spec 01 section 6.6; this slice writes its project rows of kind `schedule`.
CREATE TABLE "calendar" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"weekdays_off" smallint[] NOT NULL,
	"holidays" date[] NOT NULL,
	"extra_working_days" date[] NOT NULL,
	"hours_per_day" numeric(4, 2) NOT NULL,
	CONSTRAINT "calendar_pk" PRIMARY KEY("tenant_id","project_id","id"),
	CONSTRAINT "calendar_kind" CHECK ("calendar"."kind" in ('project', 'schedule', 'banking', 'booking')),
	CONSTRAINT "calendar_week" CHECK ("calendar"."weekdays_off" <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[] and cardinality("calendar"."weekdays_off") <= 6),
	CONSTRAINT "calendar_hours" CHECK ("calendar"."hours_per_day" > 0 and "calendar"."hours_per_day" <= 24)
);
--> statement-breakpoint
ALTER TABLE "calendar" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "programme" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"project_start" date NOT NULL,
	"data_date" date,
	"must_finish_by" date,
	"lag_calendar" text DEFAULT 'predecessor' NOT NULL,
	"project_finish" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programme_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "programme_lag_calendar" CHECK ("programme"."lag_calendar" in ('predecessor', 'successor'))
);
--> statement-breakpoint
ALTER TABLE "programme" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "programme_activity" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"wbs_node_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"kind" text NOT NULL,
	"duration_days" integer NOT NULL,
	"calendar_ref" uuid NOT NULL,
	"constraint_type" text,
	"constraint_date" date,
	"constraint2_type" text,
	"constraint2_date" date,
	"actual_start" date,
	"actual_finish" date,
	"remaining_days" integer,
	"responsible_org_id" uuid,
	"status" text NOT NULL,
	"early_start" date NOT NULL,
	"early_finish" date NOT NULL,
	"late_start" date,
	"late_finish" date,
	"total_float_days" integer,
	"free_float_days" integer,
	"critical" boolean NOT NULL,
	CONSTRAINT "programme_activity_pk" PRIMARY KEY("tenant_id","project_id","id"),
	CONSTRAINT "programme_activity_code_uq" UNIQUE("tenant_id","project_id","code"),
	CONSTRAINT "programme_activity_kind" CHECK ("programme_activity"."kind" in ('task', 'start_milestone', 'finish_milestone')),
	CONSTRAINT "programme_activity_duration" CHECK (case when "programme_activity"."kind" = 'task' then "programme_activity"."duration_days" between 1 and 20000 else "programme_activity"."duration_days" = 0 end),
	CONSTRAINT "programme_activity_constraint" CHECK (("programme_activity"."constraint_type" is null) = ("programme_activity"."constraint_date" is null) and ("programme_activity"."constraint_type" is null or "programme_activity"."constraint_type" in ('startNoEarlierThan', 'startNoLaterThan', 'finishNoEarlierThan', 'finishNoLaterThan', 'startOn', 'finishOn'))),
	CONSTRAINT "programme_activity_constraint2" CHECK (("programme_activity"."constraint2_type" is null and "programme_activity"."constraint2_date" is null) or ("programme_activity"."constraint2_date" is not null and (("programme_activity"."constraint_type" in ('startNoEarlierThan', 'finishNoEarlierThan') and "programme_activity"."constraint2_type" in ('startNoLaterThan', 'finishNoLaterThan')) or ("programme_activity"."constraint_type" in ('startNoLaterThan', 'finishNoLaterThan') and "programme_activity"."constraint2_type" in ('startNoEarlierThan', 'finishNoEarlierThan'))) is true)),
	CONSTRAINT "programme_activity_status" CHECK ("programme_activity"."status" in ('planned', 'started', 'done'))
);
--> statement-breakpoint
ALTER TABLE "programme_activity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "programme_link" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"predecessor_id" uuid NOT NULL,
	"successor_id" uuid NOT NULL,
	"type" text NOT NULL,
	"lag_days" integer NOT NULL,
	CONSTRAINT "programme_link_pk" PRIMARY KEY("tenant_id","project_id","predecessor_id","successor_id","type"),
	CONSTRAINT "programme_link_type" CHECK ("programme_link"."type" in ('FS', 'SS', 'FF', 'SF')),
	CONSTRAINT "programme_link_ends" CHECK ("programme_link"."predecessor_id" <> "programme_link"."successor_id")
);
--> statement-breakpoint
ALTER TABLE "programme_link" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme" ADD CONSTRAINT "programme_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme" ADD CONSTRAINT "programme_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme" ADD CONSTRAINT "programme_author_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_activity" ADD CONSTRAINT "programme_activity_programme_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."programme"("tenant_id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_activity" ADD CONSTRAINT "programme_activity_node_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_activity" ADD CONSTRAINT "programme_activity_calendar_fk" FOREIGN KEY ("tenant_id","project_id","calendar_ref") REFERENCES "public"."calendar"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_link" ADD CONSTRAINT "programme_link_predecessor_fk" FOREIGN KEY ("tenant_id","project_id","predecessor_id") REFERENCES "public"."programme_activity"("tenant_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_link" ADD CONSTRAINT "programme_link_successor_fk" FOREIGN KEY ("tenant_id","project_id","successor_id") REFERENCES "public"."programme_activity"("tenant_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "programme_activity_node_idx" ON "programme_activity" USING btree ("tenant_id","project_id","wbs_node_id");--> statement-breakpoint
CREATE INDEX "programme_link_successor_idx" ON "programme_link" USING btree ("tenant_id","project_id","successor_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "calendar" AS PERMISSIVE FOR ALL TO "pm_app" USING ("calendar"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "calendar"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("calendar"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "calendar"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_activity" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_activity"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_activity"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_link" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_link"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_link"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_link"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_link"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "programme" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "calendar" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "programme_activity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "programme_link" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- One change may swap two codes: uniqueness is judged at the commit.
ALTER TABLE "programme_activity" DROP CONSTRAINT "programme_activity_code_uq";
--> statement-breakpoint
ALTER TABLE "programme_activity" ADD CONSTRAINT "programme_activity_code_uq" UNIQUE("tenant_id","project_id","code") DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "programme" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "calendar", "programme_activity", "programme_link" TO "pm_app";
