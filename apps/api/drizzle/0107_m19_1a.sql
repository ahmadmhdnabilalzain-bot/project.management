-- M19-1a: the tables the AI features share (design docs/design/project-assistant.md section 2.2):
-- the switches, the monthly budget and its reservations. Additive: four new tables. Rollback:
-- revert the code and leave the tables, or drop ai_budget_reservations, ai_budget_periods,
-- ai_project_feature_settings and ai_feature_settings; they hold settings and usage counts only.
CREATE TABLE "ai_budget_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"period_start" date NOT NULL,
	"limit_micro_usd" bigint DEFAULT 0 NOT NULL,
	"reserved_micro_usd" bigint DEFAULT 0 NOT NULL,
	"spent_micro_usd" bigint DEFAULT 0 NOT NULL,
	"overshoot_micro_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_budget_periods_month_uq" UNIQUE("tenant_id","feature","period_start"),
	CONSTRAINT "ai_budget_periods_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_budget_periods_feature_valid" CHECK ("ai_budget_periods"."feature" in ('assistant', 'hints')),
	CONSTRAINT "ai_budget_periods_within_limit" CHECK ("ai_budget_periods"."reserved_micro_usd" + "ai_budget_periods"."spent_micro_usd" <= "ai_budget_periods"."limit_micro_usd"),
	CONSTRAINT "ai_budget_periods_not_negative" CHECK ("ai_budget_periods"."reserved_micro_usd" >= 0 and "ai_budget_periods"."spent_micro_usd" >= 0 and "ai_budget_periods"."overshoot_micro_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_budget_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_budget_reservations" (
	"tenant_id" uuid NOT NULL,
	"turn_id" uuid NOT NULL,
	"period_id" uuid NOT NULL,
	"amount_micro_usd" bigint DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'reserved' NOT NULL,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"settled_micro_usd" bigint,
	CONSTRAINT "ai_budget_reservations_pk" PRIMARY KEY("tenant_id","turn_id"),
	CONSTRAINT "ai_budget_reservations_state_valid" CHECK ("ai_budget_reservations"."state" in ('reserved', 'settled', 'released')),
	CONSTRAINT "ai_budget_reservations_amount_positive" CHECK ("ai_budget_reservations"."amount_micro_usd" > 0)
);
--> statement-breakpoint
ALTER TABLE "ai_budget_reservations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_feature_settings" (
	"tenant_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"max_class" text DEFAULT 'S1' NOT NULL,
	"retention_days" integer DEFAULT 30 NOT NULL,
	"monthly_budget_micro_usd" bigint DEFAULT 0 NOT NULL,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"statement_version" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_feature_settings_pk" PRIMARY KEY("tenant_id","feature"),
	CONSTRAINT "ai_feature_settings_feature_valid" CHECK ("ai_feature_settings"."feature" in ('assistant', 'hints')),
	CONSTRAINT "ai_feature_settings_class_valid" CHECK ("ai_feature_settings"."max_class" in ('S1', 'S2')),
	CONSTRAINT "ai_feature_settings_retention_range" CHECK ("ai_feature_settings"."retention_days" between 0 and 365),
	CONSTRAINT "ai_feature_settings_budget_not_negative" CHECK ("ai_feature_settings"."monthly_budget_micro_usd" >= 0),
	CONSTRAINT "ai_feature_settings_enabled_needs_budget" CHECK (not "ai_feature_settings"."enabled" or "ai_feature_settings"."monthly_budget_micro_usd" > 0),
	CONSTRAINT "ai_feature_settings_enabled_needs_acceptance" CHECK (not "ai_feature_settings"."enabled" or ("ai_feature_settings"."accepted_by" is not null and "ai_feature_settings"."statement_version" is not null))
);
--> statement-breakpoint
ALTER TABLE "ai_feature_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_project_feature_settings" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_project_feature_settings_pk" PRIMARY KEY("tenant_id","project_id","feature"),
	CONSTRAINT "ai_project_feature_settings_feature_valid" CHECK ("ai_project_feature_settings"."feature" in ('assistant', 'hints'))
);
--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_budget_periods" ADD CONSTRAINT "ai_budget_periods_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budget_reservations" ADD CONSTRAINT "ai_budget_reservations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budget_reservations" ADD CONSTRAINT "ai_budget_reservations_period_fk" FOREIGN KEY ("tenant_id","period_id") REFERENCES "public"."ai_budget_periods"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_feature_settings" ADD CONSTRAINT "ai_feature_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_feature_settings" ADD CONSTRAINT "ai_feature_settings_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_feature_settings" ADD CONSTRAINT "ai_feature_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD CONSTRAINT "ai_project_feature_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD CONSTRAINT "ai_project_feature_settings_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD CONSTRAINT "ai_project_feature_settings_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD CONSTRAINT "ai_project_feature_settings_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_budget_reservations_period_idx" ON "ai_budget_reservations" USING btree ("tenant_id","period_id");--> statement-breakpoint
CREATE INDEX "ai_budget_reservations_open_idx" ON "ai_budget_reservations" USING btree ("tenant_id","expires_at") WHERE "ai_budget_reservations"."state" = 'reserved';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_budget_periods" AS PERMISSIVE FOR ALL TO public USING ("ai_budget_periods"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_budget_periods"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_budget_reservations" AS PERMISSIVE FOR ALL TO public USING ("ai_budget_reservations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_budget_reservations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_feature_settings" AS PERMISSIVE FOR ALL TO public USING ("ai_feature_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_feature_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ai_project_feature_settings" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ai_project_feature_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_project_feature_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ai_project_feature_settings"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_project_feature_settings"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "ai_feature_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "ai_feature_settings" TO pm_app;
--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "ai_project_feature_settings" TO pm_app;
--> statement-breakpoint
ALTER TABLE "ai_budget_periods" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "ai_budget_periods" TO pm_app;
--> statement-breakpoint
ALTER TABLE "ai_budget_reservations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "ai_budget_reservations" TO pm_app;
