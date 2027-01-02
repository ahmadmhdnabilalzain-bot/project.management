-- M18-3b: filled-in forms. Two new tables, one read policy on grt_attachments, and the kind of the
-- three shipped safety forms. To take it back before a form is filled in:
-- DROP POLICY "grt_form_submission_drafts" ON "grt_attachments";
-- DROP TABLE "form_submission_revisions", "form_submissions";
-- DROP FUNCTION "form_submission_revision_is_final"(), "form_submissions_guard"();
-- The corrected kind of the shipped forms stays: they are safety forms.
CREATE TABLE "form_submission_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"values" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"correction_reason" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"signature_event_id" uuid,
	"ref" text NOT NULL,
	"definition_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"location_node_id" uuid,
	"submission_created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "form_submission_revisions_no_uq" UNIQUE("tenant_id","submission_id","revision_no"),
	CONSTRAINT "form_submission_revisions_no_positive" CHECK ("form_submission_revisions"."revision_no" >= 1),
	CONSTRAINT "form_submission_revisions_reason" CHECK (("form_submission_revisions"."correction_reason" is null) = ("form_submission_revisions"."revision_no" = 1)),
	CONSTRAINT "form_submission_revisions_hash_valid" CHECK ("form_submission_revisions"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "form_submission_revisions_values_size" CHECK (octet_length("form_submission_revisions"."values"::text) <= 262144)
);
--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "form_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"definition_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"revision_no" integer DEFAULT 0 NOT NULL,
	"draft_values" jsonb,
	"correction_reason" text,
	"location_node_id" uuid,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "form_submissions_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "form_submissions_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "form_submissions_row_version_positive" CHECK ("form_submissions"."row_version" >= 1),
	CONSTRAINT "form_submissions_status_valid" CHECK ("form_submissions"."status" in ('draft', 'submitted')),
	CONSTRAINT "form_submissions_revision_no_valid" CHECK ("form_submissions"."revision_no" >= 0),
	CONSTRAINT "form_submissions_draft_or_submitted" CHECK (("form_submissions"."status" = 'draft') = ("form_submissions"."draft_values" is not null)
        and ("form_submissions"."revision_no" = 0) = ("form_submissions"."submitted_at" is null)
        and ("form_submissions"."status" = 'draft' or "form_submissions"."revision_no" >= 1)),
	CONSTRAINT "form_submissions_correction_reason" CHECK (("form_submissions"."correction_reason" is not null) = ("form_submissions"."status" = 'draft' and "form_submissions"."revision_no" >= 1)
        and char_length("form_submissions"."correction_reason") <= 1000),
	CONSTRAINT "form_submissions_values_size" CHECK (octet_length("form_submissions"."draft_values"::text) <= 262144)
);
--> statement-breakpoint
ALTER TABLE "form_submissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ADD CONSTRAINT "form_submission_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ADD CONSTRAINT "form_submission_revisions_parent_fk" FOREIGN KEY ("tenant_id","project_id","submission_id") REFERENCES "public"."form_submissions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ADD CONSTRAINT "form_submission_revisions_org_fk" FOREIGN KEY ("tenant_id","org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_version_fk" FOREIGN KEY ("tenant_id","definition_id","version_id") REFERENCES "public"."form_version"("tenant_id","definition_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ADD CONSTRAINT "form_submission_revisions_version_fk" FOREIGN KEY ("tenant_id","definition_id","version_id") REFERENCES "public"."form_version"("tenant_id","definition_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_revisions" ADD CONSTRAINT "form_submission_revisions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_submission_revisions_log_idx" ON "form_submission_revisions" USING btree ("tenant_id","project_id","submission_created_at","submission_id");--> statement-breakpoint
CREATE INDEX "form_submissions_log_idx" ON "form_submissions" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "form_submissions_version_idx" ON "form_submissions" USING btree ("tenant_id","definition_id","version_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "form_submission_revisions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("form_submission_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submission_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("form_submission_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submission_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "form_submission_revisions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("form_submission_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "form_submission_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "form_submission_revisions"."tenant_id"
        and "record_party_grant"."project_id" = "form_submission_revisions"."project_id"
        and "record_party_grant"."record_type" = 'form_submission'
        and "record_party_grant"."record_id" = "form_submission_revisions"."submission_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("form_submission_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "form_submission_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "form_submission_revisions"."tenant_id"
        and "record_party_grant"."project_id" = "form_submission_revisions"."project_id"
        and "record_party_grant"."record_type" = 'form_submission'
        and "record_party_grant"."record_id" = "form_submission_revisions"."submission_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "form_submission_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "form_submission_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "form_submission_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "form_submission_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submission_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submission_revisions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submission_revisions"."submission_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "form_submission_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submission_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submission_revisions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submission_revisions"."submission_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "form_submission_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submission_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submission_revisions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submission_revisions"."submission_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "form_submissions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("form_submissions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submissions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("form_submissions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submissions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "form_submissions_owner_only" ON "form_submissions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("form_submissions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("form_submissions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "form_submissions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("form_submissions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "form_submissions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "form_submissions"."tenant_id"
        and "record_party_grant"."project_id" = "form_submissions"."project_id"
        and "record_party_grant"."record_type" = 'form_submission'
        and "record_party_grant"."record_id" = "form_submissions"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("form_submissions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submissions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "form_submissions" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("form_submissions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "form_submissions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "form_submissions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "form_submissions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "form_submissions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "form_submissions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submissions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submissions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submissions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "form_submissions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submissions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submissions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submissions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "form_submissions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "form_submissions"."tenant_id"
      and "record_party_grant"."project_id" = "form_submissions"."project_id"
      and "record_party_grant"."record_type" = 'form_submission'
      and "record_party_grant"."record_id" = "form_submissions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "form_submissions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('form_submissions'::regclass, 'form_submission');
--> statement-breakpoint
ALTER TABLE "form_submission_revisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('form_submission_revisions'::regclass, 'form_submission', 'submission_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "form_submissions" TO "pm_app";
--> statement-breakpoint
-- The owner, the reference, the form and its version are fixed at the start.
GRANT UPDATE ("status", "revision_no", "draft_values", "correction_reason", "location_node_id", "submitted_at", "updated_by", "updated_at", "row_version") ON "form_submissions" TO "pm_app";
--> statement-breakpoint
-- What was submitted is append only: no update or delete is granted, and the trigger below refuses
-- both for every other role too.
GRANT SELECT, INSERT ON "form_submission_revisions" TO "pm_app";
--> statement-breakpoint
CREATE FUNCTION "public"."form_submission_revision_is_final"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'a submitted revision never changes' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."form_submission_revision_is_final"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "form_submission_revisions_final" BEFORE UPDATE OR DELETE ON "public"."form_submission_revisions"
	FOR EACH ROW EXECUTE FUNCTION "public"."form_submission_revision_is_final"();
--> statement-breakpoint
CREATE FUNCTION "public"."form_submissions_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.ref IS DISTINCT FROM OLD.ref OR NEW.version_id IS DISTINCT FROM OLD.version_id THEN
		RAISE EXCEPTION 'the reference and the form version never change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status = 'submitted' AND NEW.location_node_id IS DISTINCT FROM OLD.location_node_id THEN
		RAISE EXCEPTION 'the place of a submitted form never changes' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.revision_no = OLD.revision_no AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
		RAISE EXCEPTION 'the time of a submitted form never changes' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.revision_no < OLD.revision_no THEN
		RAISE EXCEPTION 'a revision number never goes back' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."form_submissions_guard"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "form_submissions_guard" BEFORE UPDATE ON "public"."form_submissions"
	FOR EACH ROW EXECUTE FUNCTION "public"."form_submissions_guard"();
--> statement-breakpoint
CREATE TRIGGER "form_submissions_bump_row_version" BEFORE UPDATE ON "public"."form_submissions"
	FOR EACH ROW EXECUTE FUNCTION "public"."bump_row_version"();

--> statement-breakpoint
-- The three shipped forms were first seeded as plain checklists. A definition keeps its kind for
-- good, and only inspection and safety forms are read by the other parties, so it is corrected
-- here. Forced row security would hide every definition from this role.
ALTER TABLE "form_definition" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE "form_definition" SET "kind" = 'safety'
 WHERE "origin" = 'system' AND "kind" = 'checklist'
   AND "key" IN ('hse.housekeeping_weekly', 'hse.scaffold_weekly', 'hse.plant_prestart');
--> statement-breakpoint
ALTER TABLE "form_definition" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A file of a filled-in form reaches another company only once a submitted revision names it. The
-- statement before the policy tells the schema snapshot test that this draft changes the table.
ALTER TABLE "grt_attachments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "grt_form_submission_drafts" ON "grt_attachments" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "grt_attachments"."record_type" = 'form_submission'
      and "grt_attachments"."uploaded_org_id" is distinct from nullif(current_setting('app.party_org_id', true), '')::uuid
    then exists (
      select 1 from form_submission_revisions r
      where r.tenant_id = "grt_attachments"."tenant_id"
        and r.project_id = "grt_attachments"."project_id"
        and r.submission_id = "grt_attachments"."record_id"
        and jsonb_path_exists(r."values", '$.** ? (@ == $file)',
          jsonb_build_object('file', "grt_attachments"."id"))
    )
    else true end);
