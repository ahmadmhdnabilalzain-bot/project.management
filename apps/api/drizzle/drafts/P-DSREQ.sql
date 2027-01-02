CREATE TABLE "dsr_equipment_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"client_id" uuid,
	"plant_category" text NOT NULL,
	"quantity" integer NOT NULL,
	"status" text NOT NULL,
	"hours_working" numeric(7, 1) DEFAULT 0 NOT NULL,
	"hours_idle" numeric(7, 1) DEFAULT 0 NOT NULL,
	"hours_breakdown" numeric(7, 1) DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "dsr_equipment_lines_category_valid" CHECK ("dsr_equipment_lines"."plant_category" in ('tower_crane', 'mobile_crane', 'crawler_crane', 'hoist', 'mewp', 'forklift', 'excavator', 'loader', 'truck', 'pressure_vessel', 'scaffold', 'generator', 'vehicle', 'other')),
	CONSTRAINT "dsr_equipment_lines_status_valid" CHECK ("dsr_equipment_lines"."status" in ('working', 'idle', 'breakdown', 'standby')),
	CONSTRAINT "dsr_equipment_lines_quantity" CHECK ("dsr_equipment_lines"."quantity" between 1 and 1000),
	CONSTRAINT "dsr_equipment_lines_hours" CHECK ("dsr_equipment_lines"."hours_working" >= 0 and "dsr_equipment_lines"."hours_idle" >= 0 and "dsr_equipment_lines"."hours_breakdown" >= 0 and "dsr_equipment_lines"."hours_working" + "dsr_equipment_lines"."hours_idle" + "dsr_equipment_lines"."hours_breakdown" <= 24 * "dsr_equipment_lines"."quantity")
);
--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" ADD CONSTRAINT "dsr_equipment_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" ADD CONSTRAINT "dsr_equipment_lines_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" ADD CONSTRAINT "dsr_equipment_lines_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" ADD CONSTRAINT "dsr_equipment_lines_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_equipment_lines_client_uq" ON "dsr_equipment_lines" USING btree ("tenant_id","section_id","client_id") WHERE "dsr_equipment_lines"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "dsr_equipment_lines_section_idx" ON "dsr_equipment_lines" USING btree ("tenant_id","section_id","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_equipment_lines" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_equipment_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_equipment_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_equipment_lines"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_equipment_lines"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_equipment_lines_own_insert" ON "dsr_equipment_lines" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_equipment_lines"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "dsr_equipment_lines_own_update" ON "dsr_equipment_lines" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("dsr_equipment_lines"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "dsr_equipment_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "dsr_equipment_lines_guard" BEFORE INSERT OR UPDATE ON "dsr_equipment_lines"
  FOR EACH ROW EXECUTE FUNCTION "dsr_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "dsr_equipment_lines_bump_row_version" BEFORE UPDATE ON "dsr_equipment_lines"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_equipment_lines" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("plant_category", "quantity", "status", "hours_working", "hours_idle", "hours_breakdown", "deleted_at", "updated_at", "updated_by") ON "dsr_equipment_lines" TO "pm_app";
