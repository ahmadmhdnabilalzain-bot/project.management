CREATE TABLE "dsr_visitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"client_id" uuid,
	"visitor_organisation" text NOT NULL,
	"visitor_org_id" uuid,
	"party_class" text NOT NULL,
	"headcount" integer NOT NULL,
	"purpose" text NOT NULL,
	"time_in" timestamp with time zone NOT NULL,
	"time_out" timestamp with time zone,
	"lang" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "dsr_visitors_party_class_valid" CHECK ("dsr_visitors"."party_class" in ('developer', 'consultant', 'contractor', 'subcontractor', 'supplier', 'verifier', 'financier', 'authority', 'operator')),
	CONSTRAINT "dsr_visitors_headcount" CHECK ("dsr_visitors"."headcount" between 1 and 1000),
	CONSTRAINT "dsr_visitors_times" CHECK ("dsr_visitors"."time_out" is null or "dsr_visitors"."time_out" >= "dsr_visitors"."time_in"),
	CONSTRAINT "dsr_visitors_lang_valid" CHECK ("dsr_visitors"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "dsr_visitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_visitors" ADD CONSTRAINT "dsr_visitors_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_visitors" ADD CONSTRAINT "dsr_visitors_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_visitors" ADD CONSTRAINT "dsr_visitors_visitor_org_fk" FOREIGN KEY ("tenant_id","visitor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_visitors" ADD CONSTRAINT "dsr_visitors_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_visitors" ADD CONSTRAINT "dsr_visitors_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_visitors_client_uq" ON "dsr_visitors" USING btree ("tenant_id","section_id","client_id") WHERE "dsr_visitors"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "dsr_visitors_section_idx" ON "dsr_visitors" USING btree ("tenant_id","section_id","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_visitors" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_visitors"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_visitors"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_visitors"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_visitors"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_visitors_own_insert" ON "dsr_visitors" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_visitors"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "dsr_visitors_own_update" ON "dsr_visitors" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("dsr_visitors"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "dsr_visitors" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "dsr_visitors_guard" BEFORE INSERT OR UPDATE ON "dsr_visitors"
  FOR EACH ROW EXECUTE FUNCTION "dsr_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "dsr_visitors_bump_row_version" BEFORE UPDATE ON "dsr_visitors"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_visitors" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("visitor_organisation", "visitor_org_id", "party_class", "headcount", "purpose", "time_in", "time_out", "lang", "deleted_at", "updated_at", "updated_by") ON "dsr_visitors" TO "pm_app";
