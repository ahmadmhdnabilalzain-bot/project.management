-- The PDF made from a drawing file (docs/design/cad-and-print.md): one job per uploaded DXF.
-- Rollback: drop the table and its two trigger functions; the drawings and the PDFs stay.
CREATE TABLE "grt_conversion_jobs" (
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
	"report" jsonb,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_conversion_jobs_status_valid" CHECK ("grt_conversion_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_conversion_jobs_record_type_format" CHECK ("grt_conversion_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_conversion_jobs_source_sha256_format" CHECK ("grt_conversion_jobs"."source_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_conversion_jobs_result_sha256_format" CHECK ("grt_conversion_jobs"."result_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_conversion_jobs_failure_code_format" CHECK ("grt_conversion_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$'),
	CONSTRAINT "grt_conversion_jobs_confirmation_complete" CHECK (("grt_conversion_jobs"."confirmed_by" is null) = ("grt_conversion_jobs"."confirmed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "grt_conversion_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_conversion_jobs" ADD CONSTRAINT "grt_conversion_jobs_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_conversion_jobs" ADD CONSTRAINT "grt_conversion_jobs_result_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("result_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_conversion_jobs" ADD CONSTRAINT "grt_conversion_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grt_conversion_jobs_attachment_uq" ON "grt_conversion_jobs" USING btree ("attachment_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_conversion_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_conversion_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_conversion_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_conversion_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_conversion_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_conversion_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_conversion_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_conversion_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_conversion_jobs"."tenant_id"
        and g.project_id = "grt_conversion_jobs"."project_id"
        and g.record_type = "grt_conversion_jobs"."record_type"
        and g.record_id = "grt_conversion_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("grt_conversion_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_conversion_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_conversion_jobs"."tenant_id"
        and g.project_id = "grt_conversion_jobs"."project_id"
        and g.record_type = "grt_conversion_jobs"."record_type"
        and g.record_id = "grt_conversion_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    ) and "grt_conversion_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_conversion_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_conversion_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_conversion_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
-- The owner of the table is held to the policies too.
ALTER TABLE "grt_conversion_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_conversion_jobs" TO "pm_app";--> statement-breakpoint
-- CJ001 a job names another file than the one stored, CJ002 a frozen column changed,
-- CJ003 the result is not the PDF made for this job, CJ004 nothing to confirm.
-- Runs as the caller, so it sees only a file the caller's company may see.
CREATE FUNCTION "public"."grt_conversion_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status = 'queued' AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.source_sha256 AND a.status = 'clean' AND a.origin = 'uploaded'
				AND a.declared_content_type = 'image/vnd.dxf')
			AND (NEW.result_attachment_id, NEW.result_sha256, NEW.report, NEW.confirmed_by)
				IS NOT DISTINCT FROM (NULL, NULL, NULL, NULL) THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_conversion_jobs: a job is for a scanned drawing of the same record and company'
			USING ERRCODE = 'CJ001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.attachment_id,
			NEW.requested_org_id, NEW.source_sha256, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.attachment_id,
			OLD.requested_org_id, OLD.source_sha256, OLD.created_at)
		-- A recorded result and a confirmation are each set once.
		OR (OLD.result_sha256 IS NOT NULL AND (NEW.result_attachment_id, NEW.result_sha256, NEW.report)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256, OLD.report))
		OR (OLD.confirmed_by IS NOT NULL AND (NEW.confirmed_by, NEW.confirmed_at)
			IS DISTINCT FROM (OLD.confirmed_by, OLD.confirmed_at)) THEN
		RAISE EXCEPTION 'grt_conversion_jobs: a job never changes its file, result or confirmation'
			USING ERRCODE = 'CJ002';
	END IF;
	IF (NEW.result_attachment_id, NEW.result_sha256)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256)
		AND NOT coalesce(NEW.result_attachment_id = NEW.id AND NEW.report IS NOT NULL AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.result_attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.result_sha256 AND a.status = 'clean' AND a.origin = 'generated'
				AND a.declared_content_type = 'application/pdf'), false) THEN
		RAISE EXCEPTION 'grt_conversion_jobs: a result is the PDF made for this job'
			USING ERRCODE = 'CJ003';
	END IF;
	-- Only a PDF that exists can have been compared with its drawing.
	IF OLD.confirmed_by IS NULL AND NEW.confirmed_by IS NOT NULL
		AND (OLD.status <> 'succeeded' OR OLD.result_attachment_id IS NULL) THEN
		RAISE EXCEPTION 'grt_conversion_jobs: there is no PDF to confirm' USING ERRCODE = 'CJ004';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_conversion_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_conversion_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_conversion_jobs_guard"();--> statement-breakpoint
-- CJ005 a job that succeeded names its PDF. Checked at commit, because the runner marks the job
-- before the result is written, in one transaction.
CREATE FUNCTION "public"."grt_conversion_jobs_finished"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM public.grt_conversion_jobs j
		WHERE j.id = NEW.id AND j.status = 'succeeded' AND j.result_attachment_id IS NULL) THEN
		RAISE EXCEPTION 'grt_conversion_jobs: a job that succeeded has its PDF'
			USING ERRCODE = 'CJ005';
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_conversion_jobs_finished" AFTER INSERT OR UPDATE ON "grt_conversion_jobs"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."grt_conversion_jobs_finished"();
