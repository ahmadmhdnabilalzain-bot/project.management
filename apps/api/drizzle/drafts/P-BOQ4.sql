-- BOQ-4: the build-up of an item's rate and its components (both PRV), and the mark on a price
-- that came from one. Needs the tables of P-BOQ1, which is numbered first: this slice is stacked.
-- Rollback: drop boq_rate_component and boq_rate_build_up, then boq_item_price.from_build_up.
ALTER TABLE "boq_item_price" ADD COLUMN "from_build_up" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "boq_rate_build_up" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boq_rate_build_up_scope" UNIQUE("tenant_id","project_id","item_id"),
	CONSTRAINT "boq_rate_build_up_currency" CHECK ("boq_rate_build_up"."currency" = 'AED')
);
--> statement-breakpoint
ALTER TABLE "boq_rate_build_up" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "boq_rate_component" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_cost_minor" bigint NOT NULL,
	"uplift_bp" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "boq_rate_component_kind" CHECK ("boq_rate_component"."kind" in ('labour', 'material', 'plant', 'subcontract')),
	CONSTRAINT "boq_rate_component_text" CHECK (length("boq_rate_component"."name") between 1 and 200 and length("boq_rate_component"."unit") between 1 and 20),
	CONSTRAINT "boq_rate_component_quantity" CHECK ("boq_rate_component"."quantity" > 0),
	CONSTRAINT "boq_rate_component_cost" CHECK ("boq_rate_component"."unit_cost_minor" between 0 and 9000000000000000),
	CONSTRAINT "boq_rate_component_uplift" CHECK ("boq_rate_component"."uplift_bp" between 0 and 100000
        and ("boq_rate_component"."uplift_bp" = 0 or "boq_rate_component"."kind" in ('labour', 'material')))
);
--> statement-breakpoint
ALTER TABLE "boq_rate_component" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_rate_build_up" ADD CONSTRAINT "boq_rate_build_up_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_rate_build_up" ADD CONSTRAINT "boq_rate_build_up_item_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","item_id") REFERENCES "public"."boq_item"("tenant_id","project_id","bill_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_rate_build_up" ADD CONSTRAINT "boq_rate_build_up_owner_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","owner_org_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_rate_component" ADD CONSTRAINT "boq_rate_component_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_rate_component" ADD CONSTRAINT "boq_rate_component_build_up_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."boq_rate_build_up"("tenant_id","project_id","item_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "boq_rate_component" ADD CONSTRAINT "boq_rate_component_owner_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","owner_org_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "boq_rate_build_up_bill_idx" ON "boq_rate_build_up" USING btree ("tenant_id","project_id","bill_id");
--> statement-breakpoint
CREATE INDEX "boq_rate_component_item_idx" ON "boq_rate_component" USING btree ("tenant_id","project_id","item_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_rate_build_up" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "boq_rate_build_up" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_rate_component" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "boq_rate_component" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE TRIGGER "boq_rate_build_up_bump_row_version" BEFORE UPDATE ON "boq_rate_build_up"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
ALTER TABLE "boq_rate_build_up" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "boq_rate_component" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT UPDATE ("from_build_up") ON "boq_item_price" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "boq_rate_build_up", "boq_rate_component" TO "pm_app";
--> statement-breakpoint
-- A component is replaced, never changed.
GRANT UPDATE ("updated_by", "updated_at") ON "boq_rate_build_up" TO "pm_app";
