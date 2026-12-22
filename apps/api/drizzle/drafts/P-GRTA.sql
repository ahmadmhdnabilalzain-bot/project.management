-- P-GRTA: files on grant-protected records (RULINGS section 6). Generated from attachments.ts,
-- then the guard trigger and the orphan-sweep lookup. Forward only; before any row exists it is
-- undone by dropping the table and the two functions.
CREATE TABLE "grt_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_org_id" uuid NOT NULL,
	"origin" text DEFAULT 'uploaded' NOT NULL,
	"original_filename" text NOT NULL,
	"declared_content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"status" text DEFAULT 'pending_upload' NOT NULL,
	"completion_lease_until" timestamp with time zone,
	"storage_key" text NOT NULL,
	"sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"scan_attempts" integer DEFAULT 0 NOT NULL,
	"scanned_at" timestamp with time zone,
	CONSTRAINT "grt_attachments_status_valid" CHECK ("grt_attachments"."status" in ('pending_upload', 'quarantined', 'clean', 'infected', 'scan_failed', 'rejected', 'deleted')),
	CONSTRAINT "grt_attachments_origin_valid" CHECK ("grt_attachments"."origin" in ('uploaded', 'generated')),
	CONSTRAINT "grt_attachments_key_marked" CHECK ("grt_attachments"."storage_key" ~ '/protected-[^/]+$'),
	CONSTRAINT "grt_attachments_confirmed_has_sha256" CHECK ("grt_attachments"."status" not in ('quarantined', 'clean', 'infected', 'scan_failed') or "grt_attachments"."sha256" is not null),
	CONSTRAINT "grt_attachments_record_type_format" CHECK ("grt_attachments"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "grt_attachments_filename_length" CHECK (char_length("grt_attachments"."original_filename") between 1 and 255),
	CONSTRAINT "grt_attachments_sha256_format" CHECK ("grt_attachments"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "grt_attachments_size_positive" CHECK ("grt_attachments"."size_bytes" > 0),
	CONSTRAINT "grt_attachments_row_version_positive" CHECK ("grt_attachments"."row_version" >= 1),
	CONSTRAINT "grt_attachments_scan_attempts_nonnegative" CHECK ("grt_attachments"."scan_attempts" >= 0)
);

--> statement-breakpoint
ALTER TABLE "grt_attachments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_attachments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD CONSTRAINT "grt_attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD CONSTRAINT "grt_attachments_uploader_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD CONSTRAINT "grt_attachments_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "grt_attachments_project_idx" ON "grt_attachments" USING btree ("tenant_id","project_id","status");
--> statement-breakpoint
CREATE INDEX "grt_attachments_pending_age_idx" ON "grt_attachments" USING btree ("created_at") WHERE "grt_attachments"."status" = 'pending_upload';
--> statement-breakpoint
CREATE INDEX "grt_attachments_record_idx" ON "grt_attachments" USING btree ("tenant_id","record_type","record_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "grt_attachments_storage_key_uq" ON "grt_attachments" USING btree ("storage_key");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_attachments" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_attachments" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("grt_attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_attachments"."tenant_id"
        and g.project_id = "grt_attachments"."project_id"
        and g.record_type = "grt_attachments"."record_type"
        and g.record_id = "grt_attachments"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("grt_attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (
      select 1 from record_party_grant g
      where g.tenant_id = "grt_attachments"."tenant_id"
        and g.project_id = "grt_attachments"."project_id"
        and g.record_type = "grt_attachments"."record_type"
        and g.record_id = "grt_attachments"."record_id"
        and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
    ) and "grt_attachments"."uploaded_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "grt_attachments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "grt_attachments" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "grt_attachments" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "sweeper_select" ON "grt_attachments" AS PERMISSIVE FOR SELECT TO "pm_attachment_sweeper" USING ("grt_attachments"."status" in ('pending_upload', 'deleted'));
--> statement-breakpoint
CREATE POLICY "sweeper_update" ON "grt_attachments" AS PERMISSIVE FOR UPDATE TO "pm_attachment_sweeper" USING ("grt_attachments"."status" = 'pending_upload') WITH CHECK ("grt_attachments"."status" = 'deleted');
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "grt_attachments" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("grt_attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "grt_attachments" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("completion_lease_until", "id", "tenant_id", "project_id", "storage_key", "status", "created_at", "row_version") ON "grt_attachments" TO "pm_attachment_sweeper";--> statement-breakpoint
GRANT UPDATE ("status", "updated_at", "row_version") ON "grt_attachments" TO "pm_attachment_sweeper";--> statement-breakpoint
-- AT001 a frozen column changed, AT002 an illegal status change, AT003 an illegal new row.
CREATE FUNCTION "public"."grt_attachments_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.origin = 'uploaded' AND NEW.status = 'pending_upload'
			AND NEW.sha256 IS NULL AND NEW.scanned_at IS NULL THEN
			RETURN NEW;
		END IF;
		-- A generated file is finished and unscanned, so only the worker's binding may add one.
		IF NEW.origin = 'generated' AND NEW.status = 'clean' AND NEW.sha256 IS NOT NULL
			AND coalesce(current_setting('app.system_writer', true), '') = 'file_generator' THEN
			RETURN NEW;
		END IF;
		RAISE EXCEPTION 'grt_attachments: a new file is a pending upload, or generated by the worker'
			USING ERRCODE = 'AT003';
	END IF;
	IF (NEW.id, NEW.tenant_id, NEW.project_id, NEW.record_type, NEW.record_id, NEW.uploaded_by,
			NEW.uploaded_org_id, NEW.origin, NEW.original_filename, NEW.declared_content_type,
			NEW.size_bytes, NEW.created_at)
		IS DISTINCT FROM
		(OLD.id, OLD.tenant_id, OLD.project_id, OLD.record_type, OLD.record_id, OLD.uploaded_by,
			OLD.uploaded_org_id, OLD.origin, OLD.original_filename, OLD.declared_content_type,
			OLD.size_bytes, OLD.created_at)
		-- The bytes move to their stored key, and get their hash, in the one update that confirms
		-- the upload, and in no other: not the one that rejects or deletes it.
		OR (NOT (OLD.status = 'pending_upload' AND NEW.status = 'quarantined')
			AND (NEW.storage_key, NEW.sha256) IS DISTINCT FROM (OLD.storage_key, OLD.sha256)) THEN
		RAISE EXCEPTION 'grt_attachments: a file never changes its parent, uploader or content'
			USING ERRCODE = 'AT001';
	END IF;
	-- The transitions of attachment-status.ts; a test compares every pair.
	IF NEW.status <> OLD.status AND NOT (
		(OLD.status, NEW.status) IN (
			('pending_upload', 'quarantined'), ('pending_upload', 'rejected'), ('pending_upload', 'deleted'),
			('quarantined', 'clean'), ('quarantined', 'infected'), ('quarantined', 'scan_failed'),
			('quarantined', 'rejected'), ('quarantined', 'deleted'),
			('scan_failed', 'quarantined'), ('scan_failed', 'deleted'),
			('clean', 'deleted'), ('infected', 'deleted'), ('rejected', 'deleted'))) THEN
		RAISE EXCEPTION 'grt_attachments: status cannot move from % to %', OLD.status, NEW.status
			USING ERRCODE = 'AT002';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_attachments_guard" BEFORE INSERT OR UPDATE ON "grt_attachments"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_attachments_guard"();--> statement-breakpoint
-- The orphan sweep acts for no company, so grant row security hides every row from it. Without
-- this lookup it would take a stored file for an orphan and remove it.
GRANT SELECT ("tenant_id", "project_id", "storage_key", "status") ON "grt_attachments" TO "pm_grant_definer";--> statement-breakpoint
GRANT USAGE ON SCHEMA "pm_grants" TO "pm_attachment_sweeper";--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE FUNCTION "pm_grants"."attachment_status_of_key"(p_storage_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT a.status FROM public.grt_attachments a
	WHERE a.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
		AND a.project_id = nullif(current_setting('app.project_id', true), '')::uuid
		AND a.storage_key = p_storage_key
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "pm_grants"."attachment_status_of_key"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "pm_grants"."attachment_status_of_key"(text) TO "pm_attachment_sweeper";--> statement-breakpoint
RESET ROLE;
