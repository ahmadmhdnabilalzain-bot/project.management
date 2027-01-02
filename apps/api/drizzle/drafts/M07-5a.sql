-- M07-5a: snags and snag lists (design 04-quality §2.8). Generated from schema/snags.ts, then the
-- grants and triggers. Needs M07-4a first. Restore: before any snag is logged, drop the three
-- tables; after one is logged, restore the pre-migration backup.
CREATE TABLE "snag_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text,
	"scope_location_node_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "snag_lists_scope_uq" UNIQUE("tenant_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "snag_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "snag_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snag_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"by_user" uuid NOT NULL,
	"comment" text
);
--> statement-breakpoint
ALTER TABLE "snag_status_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "snags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"snag_list_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"lang" text NOT NULL,
	"location_node_id" uuid NOT NULL,
	"discipline_code" text NOT NULL,
	"priority" smallint NOT NULL,
	"criticality" text DEFAULT 'normal' NOT NULL,
	"due_on" date,
	"owner_org_id" uuid NOT NULL,
	"logged_at" timestamp with time zone NOT NULL,
	"assigned_org_id" uuid,
	"fixing_org_id" uuid,
	"checker_org_id" uuid,
	"assigned_at" timestamp with time zone,
	"rectified_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"waived_by" uuid,
	"waived_at" timestamp with time zone,
	"waived_reason" text,
	"workflow_instance_id" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "snags_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "snags_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "snags_status_valid" CHECK ("snags"."status" in ('open', 'assigned', 'rectified', 'verified', 'accepted', 'waived')),
	CONSTRAINT "snags_waived_whole" CHECK (("snags"."status" = 'waived') = ("snags"."waived_by" is not null) and ("snags"."waived_by" is null) = ("snags"."waived_at" is null) and ("snags"."waived_by" is null) = ("snags"."waived_reason" is null)),
	CONSTRAINT "snags_criticality_valid" CHECK ("snags"."criticality" in ('normal', 'critical')),
	CONSTRAINT "snags_priority_valid" CHECK ("snags"."priority" between 1 and 3),
	CONSTRAINT "snags_lang_valid" CHECK ("snags"."lang" in ('en', 'ar')),
	CONSTRAINT "snags_assigned_whole" CHECK (("snags"."status" in ('open', 'waived')) or "snags"."fixing_org_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "snags" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "snag_lists" ADD CONSTRAINT "snag_lists_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_lists" ADD CONSTRAINT "snag_lists_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_lists" ADD CONSTRAINT "snag_lists_location_fk" FOREIGN KEY ("tenant_id","project_id","scope_location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_lists" ADD CONSTRAINT "snag_lists_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_lists" ADD CONSTRAINT "snag_lists_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_status_history" ADD CONSTRAINT "snag_status_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snag_status_history" ADD CONSTRAINT "snag_status_history_snag_fk" FOREIGN KEY ("tenant_id","project_id","snag_id") REFERENCES "public"."snags"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_list_fk" FOREIGN KEY ("tenant_id","project_id","snag_list_id") REFERENCES "public"."snag_lists"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "snags" ADD CONSTRAINT "snags_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "snag_status_history_snag_idx" ON "snag_status_history" USING btree ("tenant_id","snag_id","at");
--> statement-breakpoint
CREATE INDEX "snags_page_idx" ON "snags" USING btree ("tenant_id","project_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "snags_list_idx" ON "snags" USING btree ("tenant_id","project_id","snag_list_id","status");
--> statement-breakpoint
CREATE INDEX "snags_assigned_idx" ON "snags" USING btree ("tenant_id","project_id","assigned_org_id","status");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "snag_lists" AS PERMISSIVE FOR ALL TO "pm_app" USING ("snag_lists"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snag_lists"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("snag_lists"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snag_lists"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "snag_status_history" AS PERMISSIVE FOR ALL TO "pm_app" USING ("snag_status_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snag_status_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("snag_status_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snag_status_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "snags" AS PERMISSIVE FOR ALL TO "pm_app" USING ("snags"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snags"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("snags"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "snags"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "snag_lists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "snags" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "snag_status_history" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "snags_bump_row_version" BEFORE UPDATE ON "snags"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "snag_lists" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "snags" TO "pm_app";
--> statement-breakpoint
-- The number, the list, the logger and the moment of logging never change.
GRANT UPDATE ("status", "title", "description", "lang", "location_node_id", "discipline_code", "priority", "criticality", "due_on", "assigned_org_id", "fixing_org_id", "checker_org_id", "assigned_at", "rectified_at", "verified_at", "accepted_at", "waived_by", "waived_at", "waived_reason", "workflow_instance_id", "updated_by", "updated_at", "row_version") ON "snags" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "snag_status_history" TO "pm_app";
