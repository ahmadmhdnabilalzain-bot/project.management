-- The missing daily reports that were told (design 03 section 3.2.3). The job works in a project's
-- scope, as the application login: it adds rows and never changes one.
CREATE TABLE "dsr_gaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"report_date" date NOT NULL,
	"audience" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dsr_gaps_once" UNIQUE("tenant_id","project_id","organisation_id","report_date","audience"),
	CONSTRAINT "dsr_gaps_audience_valid" CHECK ("dsr_gaps"."audience" in ('contractor', 'consultant'))
);
--> statement-breakpoint
ALTER TABLE "dsr_gaps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "dsr_gaps" ADD CONSTRAINT "dsr_gaps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dsr_gaps" ADD CONSTRAINT "dsr_gaps_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dsr_gaps" ADD CONSTRAINT "dsr_gaps_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_gaps" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_gaps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_gaps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_gaps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_gaps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "dsr_gaps" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_gaps" TO pm_app;
