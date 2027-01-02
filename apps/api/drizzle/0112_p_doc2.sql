-- P-DOC2: exports of lists to PDF and spreadsheet (ADR-0017 D4, D6). Additive: one new table.
-- Rollback: revert the code and leave the table, or drop document_export_jobs; the files it names
-- are copies of lists and may be deleted from object storage.
CREATE TABLE "document_export_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"dataset" text NOT NULL,
	"format" text NOT NULL,
	"locale" text NOT NULL,
	"filters" jsonb NOT NULL,
	"object_key" text,
	"sha256" text,
	"size_bytes" integer,
	"row_count" integer,
	"rights_sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "document_export_jobs_status_valid" CHECK ("document_export_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "document_export_jobs_format_valid" CHECK ("document_export_jobs"."format" in ('xlsx', 'pdf')),
	CONSTRAINT "document_export_jobs_locale_valid" CHECK ("document_export_jobs"."locale" in ('en', 'ar')),
	CONSTRAINT "document_export_jobs_dataset_format" CHECK ("document_export_jobs"."dataset" ~ '^[a-z][a-z-]{1,62}$'),
	CONSTRAINT "document_export_jobs_rights_sha256_format" CHECK ("document_export_jobs"."rights_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_export_jobs_sha256_format" CHECK ("document_export_jobs"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_export_jobs_failure_code_format" CHECK ("document_export_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
ALTER TABLE "document_export_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_export_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_export_jobs" ADD CONSTRAINT "document_export_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_export_jobs" ADD CONSTRAINT "document_export_jobs_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_export_jobs_asked_idx" ON "document_export_jobs" USING btree ("tenant_id","project_id","owner_org_id","requested_by","created_at");--> statement-breakpoint
CREATE INDEX "document_export_jobs_waiting_idx" ON "document_export_jobs" USING btree ("tenant_id","project_id","owner_org_id","created_at") WHERE "document_export_jobs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "document_export_jobs_file_idx" ON "document_export_jobs" USING btree ("tenant_id","project_id","owner_org_id","expires_at") WHERE "document_export_jobs"."object_key" is not null;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "document_export_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("document_export_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "document_export_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("document_export_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "document_export_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "document_export_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("document_export_jobs"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("document_export_jobs"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
-- What was asked for is written once; only the worker's progress and result change.
GRANT SELECT, INSERT ON "document_export_jobs" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "lease_token", "lease_until", "expired_leases", "failure_code", "object_key", "sha256", "size_bytes", "row_count", "rights_sha256", "expires_at") ON "document_export_jobs" TO "pm_app";
