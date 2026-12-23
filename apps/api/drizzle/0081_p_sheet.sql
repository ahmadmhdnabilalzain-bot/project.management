-- P-SHEET: the jobs that make documents for a record, and the data each is made from
-- (docs/design/document-jobs.md §5). Generated from document-render.schema.ts, then the guard
-- triggers. Forward only; before any row exists it is undone by dropping the two tables and the
-- three functions.
CREATE TABLE "grt_document_render_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"failure_detail" jsonb,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"template" text NOT NULL,
	"template_version" integer NOT NULL,
	"cause_id" uuid NOT NULL,
	"source_attachment_id" uuid,
	"cause_step_id" uuid NOT NULL,
	"requested_org_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"locale" text NOT NULL,
	"result_attachment_id" uuid,
	"result_sha256" text,
	"page_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requests" integer DEFAULT 1 NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_document_render_jobs_status_valid" CHECK ("grt_document_render_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_document_render_jobs_record_type_format" CHECK ("grt_document_render_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_document_render_jobs_template_format" CHECK ("grt_document_render_jobs"."template" ~ '^[a-z][a-z0-9-]{1,62}$'),
	CONSTRAINT "grt_document_render_jobs_locale_valid" CHECK ("grt_document_render_jobs"."locale" in ('en', 'ar')),
	CONSTRAINT "grt_document_render_jobs_result_sha256_format" CHECK ("grt_document_render_jobs"."result_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_document_render_jobs_failure_code_format" CHECK ("grt_document_render_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$')
);
--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_document_render_snapshots" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"content" jsonb NOT NULL,
	CONSTRAINT "grt_document_render_snapshots_record_type_format" CHECK ("grt_document_render_snapshots"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$')
);
--> statement-breakpoint
ALTER TABLE "grt_document_render_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD CONSTRAINT "grt_document_render_jobs_result_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("result_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD CONSTRAINT "grt_document_render_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_snapshots" ADD CONSTRAINT "grt_document_render_snapshots_job_id_grt_document_render_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."grt_document_render_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_snapshots" ADD CONSTRAINT "grt_document_render_snapshots_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD CONSTRAINT "grt_document_render_jobs_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD CONSTRAINT "grt_document_render_jobs_source_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("source_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD CONSTRAINT "grt_document_render_jobs_cause_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","template","record_id","cause_id","source_attachment_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_document_render_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_document_render_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_render_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_document_render_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_render_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_document_render_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_document_render_jobs"."tenant_id" and g.record_type = "grt_document_render_jobs"."record_type" and g.record_id = "grt_document_render_jobs"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_document_render_jobs"."tenant_id" and g.record_type = "grt_document_render_jobs"."record_type" and g.record_id = "grt_document_render_jobs"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) and "grt_document_render_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_document_render_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_document_render_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_document_render_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_document_render_snapshots" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_document_render_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_render_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_document_render_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_document_render_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_document_render_snapshots" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_document_render_snapshots"."tenant_id" and g.record_type = "grt_document_render_snapshots"."record_type" and g.record_id = "grt_document_render_snapshots"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_document_render_snapshots"."tenant_id" and g.record_type = "grt_document_render_snapshots"."record_type" and g.record_id = "grt_document_render_snapshots"."record_id" and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_document_render_snapshots" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_document_render_snapshots" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_document_render_snapshots" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_document_render_snapshots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_document_render_jobs" TO "pm_app";--> statement-breakpoint
-- A snapshot is written once: there is no UPDATE and no DELETE.
GRANT SELECT, INSERT ON "grt_document_render_snapshots" TO "pm_app";--> statement-breakpoint
-- DR001 a job does not start as asked for, DR002 a frozen column changed, DR003 the result is not
-- the file made for this job. Runs as the caller, so it sees only what the company may see.
CREATE FUNCTION "public"."grt_document_render_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status = 'queued'
			AND (NEW.result_attachment_id, NEW.result_sha256, NEW.page_count, NEW.failure_code,
				NEW.failure_detail) IS NOT DISTINCT FROM (NULL, NULL, NULL, NULL, NULL)
			-- A file it is drawn on is a scanned file of the same record.
			AND (NEW.source_attachment_id IS NULL OR EXISTS (
				SELECT 1 FROM public.grt_attachments a
				WHERE a.id = NEW.source_attachment_id AND a.tenant_id = NEW.tenant_id
					AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
					AND a.record_id = NEW.record_id AND a.status = 'clean')) THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_document_render_jobs: a job starts queued, on a file of its record'
			USING ERRCODE = 'DR001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.template,
			NEW.template_version, NEW.cause_id, NEW.source_attachment_id, NEW.cause_step_id, NEW.requested_org_id, NEW.requested_by, NEW.locale,
			NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.template,
			OLD.template_version, OLD.cause_id, OLD.source_attachment_id, OLD.cause_step_id, OLD.requested_org_id, OLD.requested_by, OLD.locale,
			OLD.created_at)
		-- A recorded result is what was checked and hashed: it is set once.
		OR (OLD.result_sha256 IS NOT NULL AND (NEW.result_attachment_id, NEW.result_sha256,
				NEW.page_count, NEW.status)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256, OLD.page_count,
				OLD.status)) THEN
		RAISE EXCEPTION 'grt_document_render_jobs: a job never changes its cause or its result'
			USING ERRCODE = 'DR002';
	END IF;
	IF (NEW.result_attachment_id, NEW.result_sha256)
			IS DISTINCT FROM (OLD.result_attachment_id, OLD.result_sha256)
		AND NOT coalesce(NEW.result_attachment_id = NEW.id AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.result_attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.result_sha256 AND a.status = 'clean' AND a.origin = 'generated'
				AND a.declared_content_type = 'application/pdf'), false) THEN
		RAISE EXCEPTION 'grt_document_render_jobs: a result is the file made for this job'
			USING ERRCODE = 'DR003';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_render_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_document_render_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_render_jobs_guard"();--> statement-breakpoint
-- DR004 a job that succeeded names its file. Checked at commit, because the runner marks the job
-- before the result is written, in one transaction.
CREATE FUNCTION "public"."grt_document_render_jobs_finished"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM public.grt_document_render_jobs j
		WHERE j.id = NEW.id AND j.status = 'succeeded' AND j.result_attachment_id IS NULL) THEN
		RAISE EXCEPTION 'grt_document_render_jobs: a job that succeeded has its file'
			USING ERRCODE = 'DR004';
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_document_render_jobs_finished" AFTER INSERT OR UPDATE ON "grt_document_render_jobs"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_render_jobs_finished"();--> statement-breakpoint
-- DR005 a snapshot is of a queued job of the same record, written by the company that asked.
CREATE FUNCTION "public"."grt_document_render_snapshots_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM public.grt_document_render_jobs j
		WHERE j.id = NEW.job_id AND j.tenant_id = NEW.tenant_id AND j.project_id = NEW.project_id
			AND j.record_type = NEW.record_type AND j.record_id = NEW.record_id AND j.status = 'queued'
			AND j.requested_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'grt_document_render_snapshots: a snapshot is of the job just asked for'
		USING ERRCODE = 'DR005';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_render_snapshots_guard" BEFORE INSERT ON "grt_document_render_snapshots"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_render_snapshots_guard"();
