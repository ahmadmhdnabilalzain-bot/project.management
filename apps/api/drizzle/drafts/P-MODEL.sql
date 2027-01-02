-- The 3D model made from an IFC file (docs/design/model-viewer.md): one job per uploaded file.
-- Rollback: put pm_grants.attachment_status_of_key back to its body of 0043_p_grta, drop the table
-- and its two trigger functions; the drawings and their files stay, and the parts in storage
-- (t/<tenant>/<project>/stored/protected-model-*) can be deleted.
CREATE TABLE "grt_model_jobs" (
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
	"manifest" jsonb,
	"part_keys" jsonb,
	"requests" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_model_jobs_status_valid" CHECK ("grt_model_jobs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "grt_model_jobs_record_type_format" CHECK ("grt_model_jobs"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_model_jobs_source_sha256_format" CHECK ("grt_model_jobs"."source_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_model_jobs_failure_code_format" CHECK ("grt_model_jobs"."failure_code" ~ '^[A-Z][A-Z0-9_]{2,63}$'),
	CONSTRAINT "grt_model_jobs_result_complete" CHECK (("grt_model_jobs"."manifest" is null) = ("grt_model_jobs"."part_keys" is null))
);
--> statement-breakpoint
ALTER TABLE "grt_model_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_model_jobs" ADD CONSTRAINT "grt_model_jobs_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_model_jobs" ADD CONSTRAINT "grt_model_jobs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grt_model_jobs_attachment_uq" ON "grt_model_jobs" USING btree ("attachment_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_model_jobs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_model_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_model_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_model_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_model_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_model_jobs" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_model_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_model_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_model_jobs"."tenant_id"
        and g.project_id = "grt_model_jobs"."project_id"
        and g.record_type = "grt_model_jobs"."record_type"
        and g.record_id = "grt_model_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("grt_model_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_model_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_model_jobs"."tenant_id"
        and g.project_id = "grt_model_jobs"."project_id"
        and g.record_type = "grt_model_jobs"."record_type"
        and g.record_id = "grt_model_jobs"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    ) and "grt_model_jobs"."requested_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_model_jobs" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_model_jobs" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_model_jobs" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "grt_model_jobs" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("grt_model_jobs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_model_jobs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
-- The owner of the table is held to the policies too.
ALTER TABLE "grt_model_jobs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_model_jobs" TO "pm_app";--> statement-breakpoint
-- MJ001 a job names another file than the one stored, MJ002 a frozen column changed,
-- MJ003 a part is not one of this job's own objects.
-- Runs as the caller, so it sees only a file the caller's company may see.
CREATE FUNCTION "public"."grt_model_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status = 'queued' AND NEW.manifest IS NULL AND EXISTS (
			SELECT 1 FROM public.grt_attachments a
			WHERE a.id = NEW.attachment_id AND a.tenant_id = NEW.tenant_id
				AND a.project_id = NEW.project_id AND a.record_type = NEW.record_type
				AND a.record_id = NEW.record_id AND a.uploaded_org_id = NEW.requested_org_id
				AND a.sha256 = NEW.source_sha256 AND a.status = 'clean' AND a.origin = 'uploaded'
				AND a.declared_content_type = 'application/x-step') THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_model_jobs: a job is for a scanned model of the same record and company'
			USING ERRCODE = 'MJ001';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.attachment_id,
			NEW.requested_org_id, NEW.source_sha256, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.attachment_id,
			OLD.requested_org_id, OLD.source_sha256, OLD.created_at)
		-- The parts are recorded once; only a job put back in the queue lets go of them.
		OR (OLD.manifest IS NOT NULL AND (NEW.manifest, NEW.part_keys)
			IS DISTINCT FROM (OLD.manifest, OLD.part_keys)
			AND NOT (NEW.status = 'queued' AND NEW.manifest IS NULL AND NEW.part_keys IS NULL)) THEN
		RAISE EXCEPTION 'grt_model_jobs: a job never changes its file or parts'
			USING ERRCODE = 'MJ002';
	END IF;
	-- A key names a file that a link will be signed for: only this job's own may be recorded.
	IF OLD.manifest IS NULL AND NEW.manifest IS NOT NULL AND NOT coalesce(
		jsonb_array_length(NEW.part_keys) = jsonb_array_length(NEW.manifest -> 'parts')
		AND NOT EXISTS (
			SELECT 1 FROM jsonb_array_elements_text(NEW.part_keys) AS k(key)
			WHERE NOT starts_with(k.key,
				't/' || NEW.tenant_id || '/' || NEW.project_id || '/stored/protected-model-'
					|| NEW.id || '-')
				OR k.key LIKE '%..%'), false) THEN
		RAISE EXCEPTION 'grt_model_jobs: a part is an object made for this job'
			USING ERRCODE = 'MJ003';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_model_jobs_guard" BEFORE INSERT OR UPDATE ON "grt_model_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_model_jobs_guard"();--> statement-breakpoint
-- MJ004 a job that succeeded names its parts. Checked at commit, because the runner marks the job
-- before the result is written, in one transaction.
CREATE FUNCTION "public"."grt_model_jobs_finished"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM public.grt_model_jobs j
		WHERE j.id = NEW.id AND j.status = 'succeeded' AND j.manifest IS NULL) THEN
		RAISE EXCEPTION 'grt_model_jobs: a job that succeeded has its parts'
			USING ERRCODE = 'MJ004';
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "grt_model_jobs_finished" AFTER INSERT OR UPDATE ON "grt_model_jobs"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."grt_model_jobs_finished"();--> statement-breakpoint
-- The orphan sweep acts for no company. A part that a job names counts as a file in use; a part
-- that no job names is what a failed or repeated conversion left, and the sweep removes it.
GRANT SELECT ("id", "tenant_id", "project_id", "part_keys") ON "grt_model_jobs" TO "pm_grant_definer";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."attachment_status_of_key"(p_storage_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT a.status FROM public.grt_attachments a
	WHERE a.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
		AND a.project_id = nullif(current_setting('app.project_id', true), '')::uuid
		AND a.storage_key = p_storage_key
	UNION ALL
	SELECT 'clean' FROM public.grt_model_jobs j
	WHERE j.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
		AND j.project_id = nullif(current_setting('app.project_id', true), '')::uuid
		AND j.id = substring(p_storage_key from '/protected-model-([0-9a-f-]{36})-')::uuid
		AND j.part_keys ? p_storage_key
$$;--> statement-breakpoint
RESET ROLE;
