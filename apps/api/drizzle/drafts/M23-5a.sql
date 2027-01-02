ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
CREATE TABLE "submission_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"system_id" uuid,
	"kind" text NOT NULL,
	"title_en" text NOT NULL,
	"title_ar" text NOT NULL,
	"responsible_org_id" uuid NOT NULL,
	"subcontractor_org_id" uuid,
	"planned_submit_date" date NOT NULL,
	"review_days" integer NOT NULL,
	"lead_time_days" integer NOT NULL,
	"required_on_site_date" date,
	"submittal_id" uuid,
	"status" text DEFAULT 'planned' NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "submission_plan_items_kind_valid" CHECK ("submission_plan_items"."kind" in ('mas', 'shop_drawing', 'method_statement', 'rams', 'drawing', 'specification', 'material_sample')),
	CONSTRAINT "submission_plan_items_status_valid" CHECK ("submission_plan_items"."status" in ('planned', 'withdrawn')),
	CONSTRAINT "submission_plan_items_days_valid" CHECK ("submission_plan_items"."review_days" between 1 and 90 and "submission_plan_items"."lead_time_days" between 0 and 730)
);
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_system_fk" FOREIGN KEY ("tenant_id","project_id","system_id") REFERENCES "public"."requirement_systems"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_responsible_fk" FOREIGN KEY ("tenant_id","responsible_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_subcontractor_fk" FOREIGN KEY ("tenant_id","subcontractor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_submittal_fk" FOREIGN KEY ("tenant_id","project_id","responsible_org_id","submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","owner_org_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submission_plan_items" ADD CONSTRAINT "submission_plan_items_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "submission_plan_items_planned_uq" ON "submission_plan_items" USING btree ("tenant_id","project_id","responsible_org_id","kind","title_en") WHERE "submission_plan_items"."status" = 'planned';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submission_plan_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submission_plan_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submission_plan_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submission_plan_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submission_plan_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "submission_plan_owner_insert" ON "submission_plan_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("submission_plan_items"."responsible_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "submission_plan_owner_update" ON "submission_plan_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("submission_plan_items"."responsible_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("submission_plan_items"."responsible_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submission_plan_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submission_plan_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submission_plan_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "submission_plan_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "submission_plan_items" TO "pm_app";
