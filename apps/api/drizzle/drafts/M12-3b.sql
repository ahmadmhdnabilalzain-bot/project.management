-- Visit periods and their notices (L-061, slice L61-VISIT; the draft is named M12-3b because a
-- draft is named by a module slice). A visit booked for a period instead of a time, the notices
-- sent about it and the project's setting for the notice before the end.
-- Prerequisite: M12-3a (authority_inspections), M12-2a (authority_project_profiles).
-- Rollback/restore: DROP TABLE "authority_visit_notices"; drop the added columns, constraints and
-- the policy "visit_period_for_tick". The periods booked would be lost.
ALTER TABLE "authority_inspections" ADD COLUMN "window_start" date;
--> statement-breakpoint
ALTER TABLE "authority_inspections" ADD COLUMN "window_end" date;
--> statement-breakpoint
ALTER TABLE "authority_inspections" ADD CONSTRAINT "authority_inspections_window_whole" CHECK (("authority_inspections"."window_start" is null) = ("authority_inspections"."window_end" is null) and "authority_inspections"."window_end" >= "authority_inspections"."window_start");
--> statement-breakpoint
ALTER TABLE "authority_inspections" DROP CONSTRAINT "authority_inspections_booked_has_time";
--> statement-breakpoint
ALTER TABLE "authority_inspections" ADD CONSTRAINT "authority_inspections_booked_has_time" CHECK ("authority_inspections"."status" not in ('scheduled', 'held') or "authority_inspections"."scheduled_start" is not null or "authority_inspections"."window_start" is not null);
--> statement-breakpoint
ALTER TABLE "authority_project_profiles" ADD COLUMN "visit_notice_days" integer DEFAULT 3 NOT NULL;
--> statement-breakpoint
ALTER TABLE "authority_project_profiles" ADD CONSTRAINT "authority_project_profiles_notice_days_valid" CHECK ("authority_project_profiles"."visit_notice_days" between 1 and 30);
--> statement-breakpoint
CREATE TABLE "authority_visit_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"inspection_id" uuid NOT NULL,
	"notice" text NOT NULL,
	"window_start" date,
	"window_end" date,
	CONSTRAINT "authority_visit_notices_notice_valid" CHECK ("authority_visit_notices"."notice" in ('booked', 'window_open', 'window_ending'))
);
--> statement-breakpoint
ALTER TABLE "authority_visit_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "authority_visit_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "authority_visit_notices" ADD CONSTRAINT "authority_visit_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "authority_visit_notices" ADD CONSTRAINT "authority_visit_notices_inspection_fk" FOREIGN KEY ("tenant_id","project_id","inspection_id") REFERENCES "public"."authority_inspections"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "authority_visit_notices_period_once_uq" ON "authority_visit_notices" USING btree ("tenant_id","inspection_id","notice","window_start","window_end") WHERE "authority_visit_notices"."notice" <> 'booked';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "authority_visit_notices" AS PERMISSIVE FOR ALL TO "pm_app" USING ("authority_visit_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "authority_visit_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("authority_visit_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "authority_visit_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "visit_notice_for_tick" ON "authority_visit_notices" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);
--> statement-breakpoint
CREATE POLICY "visit_period_for_tick" ON "authority_inspections" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("authority_inspections"."status" = 'scheduled' and "authority_inspections"."window_start" is not null and "authority_inspections"."scheduled_start" is null);
--> statement-breakpoint
GRANT SELECT, INSERT ON "authority_visit_notices" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "inspection_id", "notice", "window_start", "window_end") ON "authority_visit_notices" TO "pm_timer";
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "host_org_id", "status", "scheduled_start", "window_start", "window_end") ON "authority_inspections" TO "pm_timer";
--> statement-breakpoint
GRANT UPDATE ("window_start", "window_end") ON "authority_inspections" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("visit_notice_days") ON "authority_project_profiles" TO "pm_app";
