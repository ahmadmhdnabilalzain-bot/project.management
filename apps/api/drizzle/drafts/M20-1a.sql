-- The codes a project is built to (docs/design/ai-review-hints.md 3.3).
CREATE TABLE "project_code_basis" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"entries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "project_code_basis_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "project_code_basis_entries_list" CHECK (jsonb_typeof("project_code_basis"."entries") = 'array')
);
--> statement-breakpoint
ALTER TABLE "project_code_basis" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_code_basis" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_code_basis" ADD CONSTRAINT "project_code_basis_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict;
--> statement-breakpoint
ALTER TABLE "project_code_basis" ADD CONSTRAINT "project_code_basis_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "project_code_basis" ADD CONSTRAINT "project_code_basis_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "project_code_basis" ADD CONSTRAINT "project_code_basis_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "project_code_basis" AS PERMISSIVE FOR ALL TO "pm_app" USING ("project_code_basis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_code_basis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("project_code_basis"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_code_basis"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE TRIGGER "project_code_basis_bump_row_version" BEFORE UPDATE ON "project_code_basis"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "project_code_basis" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("entries", "updated_by", "updated_at") ON "project_code_basis" TO "pm_app";
