-- The text of uploaded files, for search (ADR-0016 section 4): a job per file and its pages, both
-- satellites of the file (class GRT), read by whoever holds the parent record.
-- Needs P-SEARCH (`public.search_vector_v1`): number it after that one.
CREATE TABLE "grt_document_pages" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"requested_org_id" uuid NOT NULL,
	"page_no" integer NOT NULL,
	"part_no" integer NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "grt_document_pages_pk" PRIMARY KEY("attachment_id","page_no","part_no"),
	CONSTRAINT "grt_document_pages_page_positive" CHECK ("grt_document_pages"."page_no" > 0 and "grt_document_pages"."part_no" > 0),
	CONSTRAINT "grt_document_pages_record_type_format" CHECK ("grt_document_pages"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$')
);
--> statement-breakpoint
ALTER TABLE "grt_document_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_text_jobs" (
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
	"page_count" integer,
	"truncated" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_text_jobs_status_valid" CHECK ("grt_text_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_text_jobs_record_type_format" CHECK ("grt_text_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_text_jobs_source_sha256_format" CHECK ("grt_text_jobs"."source_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_text_jobs_failure_code_format" CHECK ("grt_text_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
ALTER TABLE "grt_text_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_document_pages" ADD CONSTRAINT "grt_document_pages_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_pages" ADD CONSTRAINT "grt_document_pages_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_text_jobs" ADD CONSTRAINT "grt_text_jobs_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_text_jobs" ADD CONSTRAINT "grt_text_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grt_text_jobs_attachment_uq" ON "grt_text_jobs" USING btree ("attachment_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_document_pages" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_document_pages"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_pages"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_document_pages"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_pages"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_document_pages" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_document_pages"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_pages"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_document_pages"."tenant_id"
      and g.project_id = "grt_document_pages"."project_id"
      and g.record_type = "grt_document_pages"."record_type"
      and g.record_id = "grt_document_pages"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  )) WITH CHECK ("grt_document_pages"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_pages"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_document_pages"."tenant_id"
      and g.project_id = "grt_document_pages"."project_id"
      and g.record_type = "grt_document_pages"."record_type"
      and g.record_id = "grt_document_pages"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  ) and "grt_document_pages"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_document_pages" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_document_pages" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_document_pages" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_text_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_text_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_text_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_text_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_text_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_text_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_text_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_text_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_text_jobs"."tenant_id"
      and g.project_id = "grt_text_jobs"."project_id"
      and g.record_type = "grt_text_jobs"."record_type"
      and g.record_id = "grt_text_jobs"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  )) WITH CHECK ("grt_text_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_text_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
    select 1 from record_party_grant g
    where g.tenant_id = "grt_text_jobs"."tenant_id"
      and g.project_id = "grt_text_jobs"."project_id"
      and g.record_type = "grt_text_jobs"."record_type"
      and g.record_id = "grt_text_jobs"."record_id"
      and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
  ) and "grt_text_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_text_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_text_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_text_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint

ALTER TABLE "grt_text_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_document_pages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_text_jobs" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "grt_document_pages" TO "pm_app";--> statement-breakpoint

-- The text of a file that is no longer clean (removed, or found infected) is read by nobody.
CREATE POLICY "live_file" ON "grt_document_pages" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (
	EXISTS (SELECT 1 FROM "grt_attachments" a
		WHERE a.id = "grt_document_pages".attachment_id AND a.status = 'clean'));--> statement-breakpoint

ALTER TABLE "grt_document_pages" ADD COLUMN "search_words" tsvector
	GENERATED ALWAYS AS (public.search_vector_v1("body")) STORED;--> statement-breakpoint

-- DT001 a job names a file that is not the clean file of its record and company, DT002 a frozen
-- column changed. Runs as the caller, so it sees only a file the caller's company may see.
CREATE FUNCTION "public"."grt_text_jobs_guard"() RETURNS trigger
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
		RAISE EXCEPTION 'grt_text_jobs: a job is for a clean file of the same record and company'
			USING ERRCODE = 'DT001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.attachment_id,
			NEW.requested_org_id, NEW.source_sha256, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.attachment_id,
			OLD.requested_org_id, OLD.source_sha256, OLD.created_at) THEN
		RAISE EXCEPTION 'grt_text_jobs: a job never changes its file' USING ERRCODE = 'DT002';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_text_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_text_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_text_jobs_guard"();--> statement-breakpoint

-- DT003 a page is of the file its job reads, on that file's record and company.
CREATE FUNCTION "public"."grt_document_pages_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.grt_text_jobs j
		WHERE j.attachment_id = NEW.attachment_id AND j.tenant_id = NEW.tenant_id
			AND j.project_id = NEW.project_id AND j.record_type = NEW.record_type
			AND j.record_id = NEW.record_id AND j.requested_org_id = NEW.requested_org_id) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'grt_document_pages: a page belongs to the file of a job' USING ERRCODE = 'DT003';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_pages_guard" BEFORE INSERT ON "grt_document_pages"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_pages_guard"();
