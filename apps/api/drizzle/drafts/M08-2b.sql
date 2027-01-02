CREATE TABLE "observation_reporters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	CONSTRAINT "observation_reporters_one_uq" UNIQUE("tenant_id","observation_id"),
	CONSTRAINT "observation_reporters_project_uq" UNIQUE("tenant_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "observation_reporters" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "observations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"obs_type" text NOT NULL,
	"category" text NOT NULL,
	"risk_rating" text,
	"location_node_id" uuid NOT NULL,
	"description" text NOT NULL,
	"description_language" text NOT NULL,
	"raised_by" uuid NOT NULL,
	"assignee_org_id" uuid,
	"assignee_user_id" uuid,
	"action_text" text,
	"assigned_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"done_by" uuid,
	"done_at" timestamp with time zone,
	"sent_back_reason" text,
	"status" text DEFAULT 'open' NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "observations_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "observations_type_valid" CHECK ("observations"."obs_type" in ('unsafe_act', 'unsafe_condition', 'good_practice')),
	CONSTRAINT "observations_category_valid" CHECK ("observations"."category" in ('work_at_height', 'scaffold', 'excavation', 'lifting', 'electrical', 'fire', 'housekeeping', 'protective_equipment', 'plant_and_vehicles', 'other')),
	CONSTRAINT "observations_risk_valid" CHECK ("observations"."risk_rating" in ('low', 'medium', 'high')),
	CONSTRAINT "observations_condition_rated" CHECK ("observations"."obs_type" <> 'unsafe_condition' or "observations"."risk_rating" is not null),
	CONSTRAINT "observations_status_valid" CHECK ("observations"."status" in ('open', 'assigned', 'action_done', 'closed')),
	CONSTRAINT "observations_assigned" CHECK (("observations"."status" = 'open') = ("observations"."assignee_org_id" is null)),
	CONSTRAINT "observations_done" CHECK ("observations"."status" not in ('action_done', 'closed') or "observations"."done_by" is not null),
	CONSTRAINT "observations_closed" CHECK (("observations"."status" = 'closed') = ("observations"."closed_by" is not null)),
	CONSTRAINT "observations_not_self_closed" CHECK ("observations"."closed_by" is null or ("observations"."closed_by" <> "observations"."done_by" and "observations"."closed_by" is distinct from "observations"."assignee_user_id"))
);
--> statement-breakpoint
ALTER TABLE "observations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "observation_reporters" ADD CONSTRAINT "observation_reporters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "observation_reporters" ADD CONSTRAINT "observation_reporters_observation_fk" FOREIGN KEY ("tenant_id","project_id","observation_id","owner_org_id") REFERENCES "public"."observations"("tenant_id","project_id","id","owner_org_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "observations_status_idx" ON "observations" USING btree ("tenant_id","project_id","status","risk_rating");
--> statement-breakpoint
CREATE INDEX "observations_assignee_idx" ON "observations" USING btree ("tenant_id","project_id","assignee_org_id","status");
--> statement-breakpoint
CREATE INDEX "observations_location_idx" ON "observations" USING btree ("tenant_id","project_id","location_node_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "observation_reporters" AS PERMISSIVE FOR ALL TO "pm_app" USING ("observation_reporters"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observation_reporters"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("observation_reporters"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observation_reporters"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "observation_reporters" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("observation_reporters"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "observation_reporters"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "observation_reporters"."tenant_id"
        and "record_party_grant"."project_id" = "observation_reporters"."project_id"
        and "record_party_grant"."record_type" = 'observation_reporter'
        and "record_party_grant"."record_id" = "observation_reporters"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("observation_reporters"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observation_reporters"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "observation_reporters" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("observation_reporters"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observation_reporters"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "observation_reporters" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "observation_reporters" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "observation_reporters" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "observation_reporters_holder_insert" ON "observation_reporters" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("observation_reporters"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "observation_reporters_holder_update" ON "observation_reporters" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ("observation_reporters"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "observation_reporters_holder_delete" ON "observation_reporters" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("observation_reporters"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "observation_reporters_holder_read" ON "observation_reporters" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("observation_reporters"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "observations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("observations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("observations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "observations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "observations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "observations" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("category", "risk_rating", "location_node_id", "description", "description_language", "assignee_org_id", "assignee_user_id", "action_text", "assigned_at", "due_at", "done_by", "done_at", "sent_back_reason", "status", "closed_by", "closed_at", "row_version") ON "observations" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "observation_reporters" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('observation_reporters'::regclass, 'observation_reporter');
--> statement-breakpoint
GRANT SELECT, INSERT ON "observation_reporters" TO "pm_app";
