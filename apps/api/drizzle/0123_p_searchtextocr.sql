-- Scanned pages of uploaded files, read for search: a job per batch of pages, a satellite of the
-- file like `grt_text_jobs`. The words go into `grt_document_pages`.
-- Stands on its own; the code that uses it needs P-SEARCHTEXT, so number it after that one.
CREATE TABLE "grt_ocr_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"requested_org_id" uuid NOT NULL,
	"source_sha256" text NOT NULL,
	"pages" integer[] NOT NULL,
	"first_page" integer NOT NULL,
	"unread_pages" integer[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_ocr_jobs_status_valid" CHECK ("grt_ocr_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_ocr_jobs_record_type_format" CHECK ("grt_ocr_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_ocr_jobs_source_sha256_format" CHECK ("grt_ocr_jobs"."source_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_ocr_jobs_failure_code_format" CHECK ("grt_ocr_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$'),
	CONSTRAINT "grt_ocr_jobs_pages_present" CHECK (cardinality("grt_ocr_jobs"."pages") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "grt_ocr_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_ocr_jobs" ADD CONSTRAINT "grt_ocr_jobs_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_ocr_jobs" ADD CONSTRAINT "grt_ocr_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "grt_ocr_jobs_batch_uq" ON "grt_ocr_jobs" USING btree ("attachment_id","first_page");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_ocr_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_ocr_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_ocr_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_ocr_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_ocr_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_ocr_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_ocr_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_ocr_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_ocr_jobs"."tenant_id"
      and g.project_id = "grt_ocr_jobs"."project_id"
      and g.record_type = "grt_ocr_jobs"."record_type"
      and g.record_id = "grt_ocr_jobs"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  )) WITH CHECK ("grt_ocr_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_ocr_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_ocr_jobs"."tenant_id"
      and g.project_id = "grt_ocr_jobs"."project_id"
      and g.record_type = "grt_ocr_jobs"."record_type"
      and g.record_id = "grt_ocr_jobs"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  ) and "grt_ocr_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_ocr_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_ocr_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_ocr_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "grt_ocr_jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_ocr_jobs" TO "pm_app";
--> statement-breakpoint
-- DT001 a job names a file that is not the clean file of its record and company, DT002 a frozen
-- column changed. Runs as the caller, so it sees only a file the caller's company may see.
CREATE FUNCTION "public"."grt_ocr_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status = 'queued' AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.source_sha256 AND a.status = 'clean') THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_ocr_jobs: a job is for a clean file of the same record and company'
			USING ERRCODE = 'DT001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.attachment_id,
			NEW.requested_org_id, NEW.source_sha256, NEW.pages, NEW.first_page, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.attachment_id,
			OLD.requested_org_id, OLD.source_sha256, OLD.pages, OLD.first_page, OLD.created_at) THEN
		RAISE EXCEPTION 'grt_ocr_jobs: a job never changes its file' USING ERRCODE = 'DT002';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "grt_ocr_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_ocr_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_ocr_jobs_guard"();
