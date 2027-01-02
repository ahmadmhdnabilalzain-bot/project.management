CREATE TABLE "blocker_late_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"blocker_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocker_late_notices_once_uq" UNIQUE("tenant_id","blocker_id")
);
--> statement-breakpoint
ALTER TABLE "blocker_late_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Already on: named so the draft says that the policies of `blockers` change.
ALTER TABLE "blockers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "blocker_late_notices" ADD CONSTRAINT "blocker_late_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocker_late_notices" ADD CONSTRAINT "blocker_late_notices_blocker_fk" FOREIGN KEY ("tenant_id","project_id","blocker_id") REFERENCES "public"."blockers"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "late_for_tick" ON "blockers" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("blockers"."status" = 'open' and "blockers"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "late_notice_for_tick" ON "blocker_late_notices" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "blocker_late_notices" AS PERMISSIVE FOR ALL TO "pm_app" USING ("blocker_late_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "blocker_late_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("blocker_late_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "blocker_late_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "blocker_late_notices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "blocker_late_notices" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON "blocker_late_notices" TO "pm_app";--> statement-breakpoint
-- The raise names the engine instance of the blocker.
GRANT UPDATE ("workflow_instance_id") ON "blockers" TO "pm_app";--> statement-breakpoint
-- The lateness job (pm_timer) reads ids and the date only, and writes nothing.
GRANT SELECT ("id", "tenant_id", "project_id", "needed_by", "status", "deleted_at") ON "blockers" TO "pm_timer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "blocker_id") ON "blocker_late_notices" TO "pm_timer";
