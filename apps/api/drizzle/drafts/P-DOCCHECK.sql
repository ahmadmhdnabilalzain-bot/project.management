-- The automatic check of a staff or company document against its files (M11-9, L-057): a job per
-- check and the notes it writes. Class PRV: only the company that holds the paper reads or writes.
-- pm_app has no DELETE. The newest job of a paper counts.
-- Rollback: DROP TABLE "document_check_notes", "prv_document_check_jobs".
CREATE TABLE "prv_document_check_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"check_no" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prv_document_check_jobs_status_valid" CHECK ("prv_document_check_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "prv_document_check_jobs_record_type_valid" CHECK ("prv_document_check_jobs"."record_type" in ('person_document', 'company_document')),
	CONSTRAINT "prv_document_check_jobs_failure_code_format" CHECK ("prv_document_check_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
CREATE TABLE "document_check_notes" (
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"field" text,
	"kind" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_check_notes_record_type_valid" CHECK ("document_check_notes"."record_type" in ('person_document', 'company_document')),
	CONSTRAINT "document_check_notes_kind_valid" CHECK (("document_check_notes"."kind" = 'mismatch' and "document_check_notes"."field" in ('number', 'issue_date', 'expiry_date'))
        or ("document_check_notes"."kind" = 'not_run' and "document_check_notes"."field" is null))
);
--> statement-breakpoint
ALTER TABLE "prv_document_check_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_check_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prv_document_check_jobs" ADD CONSTRAINT "prv_document_check_jobs_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_check_notes" ADD CONSTRAINT "document_check_notes_job_id_prv_document_check_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."prv_document_check_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_check_notes" ADD CONSTRAINT "document_check_notes_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prv_document_check_jobs_record_uq" ON "prv_document_check_jobs" USING btree ("tenant_id","owner_org_id","record_id","check_no");--> statement-breakpoint
CREATE INDEX "document_check_notes_job_idx" ON "document_check_notes" USING btree ("job_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "prv_document_check_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("prv_document_check_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("prv_document_check_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "prv_document_check_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("prv_document_check_jobs"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("prv_document_check_jobs"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "document_check_notes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("document_check_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("document_check_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "document_check_notes" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("document_check_notes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("document_check_notes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "prv_document_check_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_check_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "prv_document_check_jobs" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "document_check_notes" TO "pm_app";
