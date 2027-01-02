-- BOQ-3: the scale a company set on a drawing sheet, and what it measured there. Both are PRV.
-- Needs the tables of P-BOQ1, which is numbered first: this slice is stacked on it.
-- Rollback: drop boq_measurement and drawing_scale. Nothing else refers to them.
CREATE TABLE "boq_measurement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"page_no" integer NOT NULL,
	"bill_id" uuid,
	"item_lineage_id" uuid,
	"kind" text NOT NULL,
	"points" jsonb NOT NULL,
	"multiplier" numeric(12, 4),
	"is_deduction" boolean DEFAULT false NOT NULL,
	"label" text NOT NULL,
	"value" numeric(18, 4) NOT NULL,
	"unit" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boq_measurement_page" CHECK ("boq_measurement"."page_no" between 1 and 2000),
	CONSTRAINT "boq_measurement_link" CHECK (num_nonnulls("boq_measurement"."bill_id", "boq_measurement"."item_lineage_id") <> 1),
	CONSTRAINT "boq_measurement_kind" CHECK ("boq_measurement"."kind" in ('length', 'area', 'count')),
	CONSTRAINT "boq_measurement_unit" CHECK ("boq_measurement"."unit" in ('m', 'm2', 'm3', 'nr')),
	CONSTRAINT "boq_measurement_value" CHECK ("boq_measurement"."value" > 0),
	CONSTRAINT "boq_measurement_label" CHECK (length("boq_measurement"."label") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "boq_measurement" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "drawing_scale" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"page_no" integer NOT NULL,
	"method" text NOT NULL,
	"points" jsonb,
	"distance_mm" numeric(14, 2),
	"ratio" numeric(10, 2),
	"mm_per_point" numeric(20, 8) NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_scale_sheet_uq" UNIQUE("tenant_id","project_id","owner_org_id","revision_id","file_sha256","page_no"),
	CONSTRAINT "drawing_scale_page" CHECK ("drawing_scale"."page_no" between 1 and 2000),
	CONSTRAINT "drawing_scale_method" CHECK (("drawing_scale"."method" = 'points' and "drawing_scale"."points" is not null and "drawing_scale"."distance_mm" > 0 and "drawing_scale"."ratio" is null)
        or ("drawing_scale"."method" = 'ratio' and "drawing_scale"."ratio" > 0 and "drawing_scale"."points" is null and "drawing_scale"."distance_mm" is null)),
	CONSTRAINT "drawing_scale_positive" CHECK ("drawing_scale"."mm_per_point" > 0)
);
--> statement-breakpoint
ALTER TABLE "drawing_scale" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_measurement" ADD CONSTRAINT "boq_measurement_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_measurement" ADD CONSTRAINT "boq_measurement_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_measurement" ADD CONSTRAINT "boq_measurement_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","owner_org_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_scale" ADD CONSTRAINT "drawing_scale_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_scale" ADD CONSTRAINT "drawing_scale_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "boq_measurement_sheet_idx" ON "boq_measurement" USING btree ("tenant_id","project_id","owner_org_id","revision_id");
--> statement-breakpoint
CREATE INDEX "boq_measurement_item_idx" ON "boq_measurement" USING btree ("tenant_id","project_id","bill_id","item_lineage_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_measurement" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "boq_measurement" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_scale" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "drawing_scale" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE TRIGGER "drawing_scale_bump_row_version" BEFORE UPDATE ON "drawing_scale"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "boq_measurement_bump_row_version" BEFORE UPDATE ON "boq_measurement"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "drawing_scale" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boq_measurement" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A scale is corrected, never removed. What it was measured on never changes.
GRANT SELECT, INSERT ON "drawing_scale" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("method", "points", "distance_mm", "ratio", "mm_per_point", "updated_by", "updated_at") ON "drawing_scale" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "boq_measurement" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("bill_id", "item_lineage_id", "label", "multiplier", "is_deduction", "value", "unit") ON "boq_measurement" TO "pm_app";
