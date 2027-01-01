CREATE TABLE "risk" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"risk_no" integer NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"probability" integer NOT NULL,
	"impact" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"description" text,
	"mitigation" text,
	"review_on" date,
	"closed_on" date,
	"close_note" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_number_uq" UNIQUE("tenant_id","project_id","owner_org_id","risk_no"),
	CONSTRAINT "risk_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "risk_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "risk_number_positive" CHECK ("risk"."risk_no" >= 1),
	CONSTRAINT "risk_category_valid" CHECK ("risk"."category" in ('design', 'procurement', 'construction', 'safety', 'commercial', 'authority', 'other')),
	CONSTRAINT "risk_status_valid" CHECK ("risk"."status" in ('open', 'closed')),
	CONSTRAINT "risk_probability_valid" CHECK ("risk"."probability" between 1 and 5),
	CONSTRAINT "risk_impact_valid" CHECK ("risk"."impact" between 1 and 5),
	CONSTRAINT "risk_closed_has_date_and_note" CHECK (("risk"."status" = 'closed') = ("risk"."closed_on" is not null) and ("risk"."status" = 'closed') = ("risk"."close_note" is not null))
);
--> statement-breakpoint
ALTER TABLE "risk" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "risk_cost" (
	"risk_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"cost_impact_minor" bigint NOT NULL,
	"contingency_minor" bigint NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_cost_amounts_valid" CHECK ("risk_cost"."cost_impact_minor" between 0 and 9000000000000000 and "risk_cost"."contingency_minor" between 0 and 9000000000000000),
	CONSTRAINT "risk_cost_currency_valid" CHECK ("risk_cost"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "risk_cost" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_cost" ADD CONSTRAINT "risk_cost_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_cost" ADD CONSTRAINT "risk_cost_risk_fk" FOREIGN KEY ("tenant_id","project_id","risk_id","owner_org_id") REFERENCES "public"."risk"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "risk_cost_owner_idx" ON "risk_cost" USING btree ("tenant_id","project_id","owner_org_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "risk" AS PERMISSIVE FOR ALL TO "pm_app" USING ("risk"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "risk"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("risk"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "risk"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "risk" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("risk"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "risk"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "risk"."tenant_id"
        and "record_party_grant"."project_id" = "risk"."project_id"
        and "record_party_grant"."record_type" = 'risk'
        and "record_party_grant"."record_id" = "risk"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("risk"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "risk"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "risk" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("risk"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "risk"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "risk" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "risk" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "risk" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "risk" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "risk"."tenant_id"
      and "record_party_grant"."project_id" = "risk"."project_id"
      and "record_party_grant"."record_type" = 'risk'
      and "record_party_grant"."record_id" = "risk"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "risk" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "risk"."tenant_id"
      and "record_party_grant"."project_id" = "risk"."project_id"
      and "record_party_grant"."record_type" = 'risk'
      and "record_party_grant"."record_id" = "risk"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "risk" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "risk"."tenant_id"
      and "record_party_grant"."project_id" = "risk"."project_id"
      and "record_party_grant"."record_type" = 'risk'
      and "record_party_grant"."record_id" = "risk"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "risk_cost" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "risk_cost" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "risk" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('risk'::regclass, 'risk');--> statement-breakpoint
ALTER TABLE "risk_cost" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "risk", "risk_cost" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("title", "category", "probability", "impact", "status", "description", "mitigation", "review_on", "closed_on", "close_note", "updated_at") ON "risk" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "cost_impact_minor", "contingency_minor", "updated_by", "updated_at") ON "risk_cost" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "risk_bump_row_version" BEFORE UPDATE ON "risk"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "risk_cost_bump_row_version" BEFORE UPDATE ON "risk_cost"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
