-- M02-7a (design 02 §2.13.3): which consultant reviews a discipline, when it is not the lead
-- consultant.
-- Restore: drop `review_routing_rules`.
CREATE TABLE "review_routing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"discipline_code" text NOT NULL,
	"consultant_participant_id" uuid NOT NULL,
	"active" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "review_routing_rules_discipline_uq" UNIQUE("tenant_id","project_id","discipline_code")
);
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_participant_fk" FOREIGN KEY ("tenant_id","project_id","consultant_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "review_routing_rules" AS PERMISSIVE FOR ALL TO "pm_app" USING ("review_routing_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_routing_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("review_routing_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_routing_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "review_routing_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "review_routing_rules" TO "pm_app";
