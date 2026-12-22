-- M02-3a: the job that makes the canonical copy of an uploaded PDF (docs/design/document-jobs.md).
-- Generated from document-job.schema.ts, then the guard trigger. Forward only; before any row
-- exists it is undone by dropping the table and the function.
CREATE TABLE "grt_document_jobs" (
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
	"result_attachment_id" uuid,
	"result_sha256" text,
	"hidden_layers" integer,
	"omitted_marks" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_document_jobs_status_valid" CHECK ("grt_document_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_document_jobs_record_type_format" CHECK ("grt_document_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_document_jobs_source_sha256_format" CHECK ("grt_document_jobs"."source_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_document_jobs_result_sha256_format" CHECK ("grt_document_jobs"."result_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_document_jobs_failure_code_format" CHECK ("grt_document_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_result_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("result_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grt_document_jobs_attachment_uq" ON "grt_document_jobs" USING btree ("attachment_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_document_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_document_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_document_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_document_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_document_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_document_jobs"."tenant_id"
        and g.project_id = "grt_document_jobs"."project_id"
        and g.record_type = "grt_document_jobs"."record_type"
        and g.record_id = "grt_document_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("grt_document_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_document_jobs"."tenant_id"
        and g.project_id = "grt_document_jobs"."project_id"
        and g.record_type = "grt_document_jobs"."record_type"
        and g.record_id = "grt_document_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    ) and "grt_document_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_document_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_document_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_document_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "grt_document_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_document_jobs" TO "pm_app";--> statement-breakpoint
-- DJ001 a job names another file than the one stored, DJ002 a frozen column changed,
-- DJ003 the result is not the copy made for this job.
-- Runs as the caller, so it sees only a file the caller's company may see.
CREATE FUNCTION "public"."grt_document_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status = 'queued' AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.source_sha256 AND a.status = 'clean' AND a.origin = 'uploaded'
				AND a.declared_content_type = 'application/pdf')
			AND (NEW.result_attachment_id, NEW.result_sha256, NEW.hidden_layers, NEW.omitted_marks)
				IS NOT DISTINCT FROM (NULL, NULL, NULL, NULL) THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_document_jobs: a job is for a scanned PDF of the same record and company'
			USING ERRCODE = 'DJ001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.attachment_id,
			NEW.requested_org_id, NEW.source_sha256, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.attachment_id,
			OLD.requested_org_id, OLD.source_sha256, OLD.created_at)
		-- A recorded result is what was checked and hashed: it is set once.
		OR (OLD.result_sha256 IS NOT NULL AND (NEW.result_attachment_id, NEW.result_sha256, NEW.hidden_layers,
				NEW.omitted_marks)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256, OLD.hidden_layers,
				OLD.omitted_marks)) THEN
		RAISE EXCEPTION 'grt_document_jobs: a job never changes its file or its result'
			USING ERRCODE = 'DJ002';
	END IF;
	-- The result is the file the worker made for this job: named by it, with the recorded hash.
	IF (NEW.result_attachment_id, NEW.result_sha256)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256)
		AND NOT coalesce(NEW.result_attachment_id = NEW.id AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.result_attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.result_sha256 AND a.status = 'clean' AND a.origin = 'generated'
				AND a.declared_content_type = 'application/pdf'), false) THEN
		RAISE EXCEPTION 'grt_document_jobs: a result is the copy made for this job'
			USING ERRCODE = 'DJ003';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_document_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_jobs_guard"();--> statement-breakpoint
-- DJ004 a job that succeeded names its copy. Checked at commit, because the runner marks the job
-- before the result is written, in one transaction.
CREATE FUNCTION "public"."grt_document_jobs_finished"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM public.grt_document_jobs j
		WHERE j.id = NEW.id AND j.status = 'succeeded' AND j.result_attachment_id IS NULL) THEN
		RAISE EXCEPTION 'grt_document_jobs: a job that succeeded has its copy'
			USING ERRCODE = 'DJ004';
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_document_jobs_finished" AFTER INSERT OR UPDATE ON "grt_document_jobs"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_jobs_finished"();
