CREATE TABLE "commitment_allocation" (
	"cost_code_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	CONSTRAINT "commitment_allocation_pk" PRIMARY KEY("cost_code_id","contract_id"),
	CONSTRAINT "commitment_allocation_amount_valid" CHECK ("commitment_allocation"."amount_minor" between 0 and 10000000000000)
);
--> statement-breakpoint
ALTER TABLE "commitment_allocation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_budget" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "cost_budget_pk" PRIMARY KEY("tenant_id","project_id","owner_org_id"),
	CONSTRAINT "cost_budget_currency_valid" CHECK ("cost_budget"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "cost_budget" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cost_code" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"budget_minor" bigint NOT NULL,
	"forecast_minor" bigint,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cost_code_code_uq" UNIQUE("tenant_id","project_id","owner_org_id","code"),
	CONSTRAINT "cost_code_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "cost_code_code_valid" CHECK ("cost_code"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,23}$'),
	CONSTRAINT "cost_code_budget_valid" CHECK ("cost_code"."budget_minor" between 0 and 10000000000000),
	CONSTRAINT "cost_code_forecast_valid" CHECK ("cost_code"."forecast_minor" between 0 and 10000000000000)
);
--> statement-breakpoint
ALTER TABLE "cost_code" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "commitment_allocation" ADD CONSTRAINT "commitment_allocation_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_allocation" ADD CONSTRAINT "commitment_allocation_code_fk" FOREIGN KEY ("tenant_id","project_id","cost_code_id","owner_org_id") REFERENCES "public"."cost_code"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_allocation" ADD CONSTRAINT "commitment_allocation_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_budget" ADD CONSTRAINT "cost_budget_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_budget" ADD CONSTRAINT "cost_budget_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_budget" ADD CONSTRAINT "cost_budget_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_code" ADD CONSTRAINT "cost_code_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_code" ADD CONSTRAINT "cost_code_budget_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id") REFERENCES "public"."cost_budget"("tenant_id","project_id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commitment_allocation_owner_idx" ON "commitment_allocation" USING btree ("tenant_id","project_id","owner_org_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "commitment_allocation" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "commitment_allocation" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "cost_budget" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "cost_budget" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "cost_code" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "cost_code" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "cost_budget" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cost_code" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "commitment_allocation" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "cost_budget", "cost_code", "commitment_allocation" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("code", "name", "budget_minor", "forecast_minor", "updated_by", "updated_at") ON "cost_code" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("amount_minor") ON "commitment_allocation" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "cost_code_bump_row_version" BEFORE UPDATE ON "cost_code"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
