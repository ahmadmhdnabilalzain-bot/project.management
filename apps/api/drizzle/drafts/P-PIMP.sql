-- Programme file imports (design docs/design/programme.md §4 and §7). Class PRV: the uploader's.
-- Forward only. Rollback: DROP TABLE programme_import;
CREATE TABLE "programme_import" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"format" text NOT NULL,
	"status" text DEFAULT 'awaiting_file' NOT NULL,
	"attachment_id" uuid,
	"report" jsonb,
	"mapping" jsonb,
	"file_hash" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "programme_import_pk" PRIMARY KEY("tenant_id","project_id","id"),
	CONSTRAINT "programme_import_format" CHECK ("programme_import"."format" in ('xer', 'xml')),
	CONSTRAINT "programme_import_status" CHECK ("programme_import"."status" in ('awaiting_file', 'invalid', 'applied')),
	CONSTRAINT "programme_import_report_size" CHECK (octet_length("programme_import"."report"::text) <= 16777216)
);
--> statement-breakpoint
ALTER TABLE "programme_import" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "programme_import" ADD CONSTRAINT "programme_import_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_import" ADD CONSTRAINT "programme_import_author_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programme_import" ADD CONSTRAINT "programme_import_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "programme_import" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("programme_import"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("programme_import"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "programme_import" AS PERMISSIVE FOR ALL TO "pm_app" USING ("programme_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("programme_import"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "programme_import"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "programme_import" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "programme_import" TO "pm_app";
