-- M02-4a, submittals and their revisions (design 02 §2.4.1), class GRT.
-- Each table is its own record type, so a draft revision is granted to its owner alone.
-- No DELETE grant: a numbered record is withdrawn, and a draft leaves by `deleted_at`.
-- Restore: before the first submittal row, in one transaction: drop the trigger `drawing_revisions_source`,
-- its function `drawing_revision_keeps_its_source()` and the column `drawing_revisions.source_submittal_revision_id`
-- (its foreign key goes with it); drop the tables `submittal_review_steps`, `submittal_files`, `submittals` and
-- `submittal_revisions`; then drop `submittal_ref_is_write_once()`, `submittal_revision_keeps_contributors()`,
-- `submittal_revision_is_evidence()`, `submittal_file_follows_its_revision()`, `submittal_file_counts_its_uploader()`
-- and `submittal_review_step_is_evidence()`. After a submittal exists, restore the pre-migration backup, because its
-- number is already issued.
CREATE TABLE "submittal_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"submittal_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"title_en" text,
	"title_ar" text,
	"spec_section" text,
	"country_of_origin" text,
	"drawing_ref" text,
	"discipline_code" text,
	"wbs_node_id" uuid,
	"location_node_id" uuid,
	"subcontractor_org_id" uuid,
	"workflow_instance_id" uuid,
	"workflow_cycle" integer,
	"submitted_at" timestamp with time zone,
	"contributor_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	CONSTRAINT "submittal_revisions_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "submittal_revisions_number_uq" UNIQUE("tenant_id","submittal_id","revision_no"),
	CONSTRAINT "submittal_revisions_workflow_uq" UNIQUE("tenant_id","workflow_instance_id","workflow_cycle"),
	CONSTRAINT "submittal_revisions_row_version_positive" CHECK ("submittal_revisions"."row_version" >= 1),
	CONSTRAINT "submittal_revisions_number_positive" CHECK ("submittal_revisions"."revision_no" >= 1),
	CONSTRAINT "submittal_revisions_state_valid" CHECK ("submittal_revisions"."state" in ('draft', 'submitted', 'in_review', 'returned', 'rejected', 'approved', 'approved_with_comments', 'withdrawn', 'discarded')),
	CONSTRAINT "submittal_revisions_discipline_code_valid" CHECK ("submittal_revisions"."discipline_code" ~ '^[A-Z0-9]{1,10}$'),
	CONSTRAINT "submittal_revisions_title_present" CHECK (not (coalesce(btrim("submittal_revisions"."title_en"), '') = '' and coalesce(btrim("submittal_revisions"."title_ar"), '') = '')),
	CONSTRAINT "submittal_revisions_country_valid" CHECK ("submittal_revisions"."country_of_origin" ~ '^[A-Z]{2}$'),
	CONSTRAINT "submittal_revisions_workflow_pair" CHECK (("submittal_revisions"."workflow_instance_id" is null) = ("submittal_revisions"."workflow_cycle" is null))
);
--> statement-breakpoint
ALTER TABLE "submittal_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"ref" text,
	"kind" text NOT NULL,
	"handler_user_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "submittals_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "submittals_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "submittals_row_version_positive" CHECK ("submittals"."row_version" >= 1),
	CONSTRAINT "submittals_kind_valid" CHECK ("submittals"."kind" in ('mas', 'shop_drawing')),
	CONSTRAINT "submittals_numbered_not_deleted" CHECK ("submittals"."deleted_at" is null or "submittals"."ref" is null)
);
--> statement-breakpoint
ALTER TABLE "submittals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_submittal_fk" FOREIGN KEY ("tenant_id","project_id","submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_owner_submittal_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_subcontractor_fk" FOREIGN KEY ("tenant_id","subcontractor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_handler_fk" FOREIGN KEY ("tenant_id","handler_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_revisions_one_draft_uq" ON "submittal_revisions" USING btree ("tenant_id","submittal_id") WHERE "submittal_revisions"."state" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "submittals_ref_uq" ON "submittals" USING btree ("tenant_id","project_id","ref") WHERE "submittals"."ref" is not null;--> statement-breakpoint
CREATE INDEX "submittals_register_idx" ON "submittals" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_revisions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_revisions" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_revisions"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_revisions"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_revisions"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "submittal_revisions" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("submittal_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittals" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittals" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittals"."tenant_id"
        and "record_party_grant"."project_id" = "submittals"."project_id"
        and "record_party_grant"."record_type" = 'submittal'
        and "record_party_grant"."record_id" = "submittals"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "submittals" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("submittals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "submittals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('submittals'::regclass, 'submittal');--> statement-breakpoint
ALTER TABLE "submittal_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('submittal_revisions'::regclass, 'submittal_revision');--> statement-breakpoint
SELECT public.grt_declare_record_parent('submittal_revision', 'submittal', 'submittal_id');--> statement-breakpoint
CREATE TRIGGER "submittals_bump_row_version" BEFORE UPDATE ON "submittals"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "submittal_revisions_bump_row_version" BEFORE UPDATE ON "submittal_revisions"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
-- A number is issued once: never changed and never taken back, whoever writes. A numbered record
-- also keeps its owner and kind.
CREATE FUNCTION "submittal_ref_is_write_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.ref IS NOT NULL THEN
		IF NEW.ref IS DISTINCT FROM OLD.ref THEN
			RAISE EXCEPTION 'the number of a submittal cannot change' USING ERRCODE = 'check_violation';
		END IF;
		IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
			RAISE EXCEPTION 'the owner and kind of a numbered submittal cannot change' USING ERRCODE = 'check_violation';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittals_ref_write_once" BEFORE UPDATE ON "submittals"
FOR EACH ROW EXECUTE FUNCTION "submittal_ref_is_write_once"();--> statement-breakpoint
-- A revision that left draft is evidence: its content is frozen here, not only in the service.
-- It returns to draft only by recall, from submitted or in_review, which clears the submission
-- (the engine pair and time) so the next submit gets a new cycle. That no decision exists yet is
-- the engine's rule, checked by the service.
-- Whoever prepared a record cannot approve it (RULINGS): the database keeps the list, so no write
-- path can leave a name out or take one off.
CREATE FUNCTION "submittal_revision_keeps_contributors"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		NEW.contributor_ids := array_remove(ARRAY[NEW.created_by, NEW.updated_by], NULL);
	ELSIF OLD.state = 'draft' THEN
		-- A draft's list only grows: what was there, what a trigger adds, and who writes now.
		NEW.contributor_ids := ARRAY(
			SELECT DISTINCT person
			FROM unnest(OLD.contributor_ids || NEW.contributor_ids || NEW.updated_by) AS person
			WHERE person IS NOT NULL
		);
	ELSE
		NEW.contributor_ids := OLD.contributor_ids;
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_revisions_contributors" BEFORE INSERT OR UPDATE ON "submittal_revisions"
	FOR EACH ROW EXECUTE FUNCTION "submittal_revision_keeps_contributors"();--> statement-breakpoint
CREATE FUNCTION "submittal_revision_is_evidence"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_recall boolean := NEW.state = 'draft' AND OLD.state IN ('submitted', 'in_review');
BEGIN
	IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id
		OR NEW.submittal_id IS DISTINCT FROM OLD.submittal_id
		OR NEW.revision_no IS DISTINCT FROM OLD.revision_no THEN
		RAISE EXCEPTION 'a revision stays with its submittal, owner and number' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.state = 'draft' THEN
		RETURN NEW;
	END IF;
	IF NEW.state = 'draft' AND NOT v_recall THEN
		RAISE EXCEPTION 'only a recall returns a revision to draft' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.title_en, NEW.title_ar, NEW.spec_section, NEW.country_of_origin, NEW.drawing_ref,
			NEW.discipline_code, NEW.wbs_node_id, NEW.location_node_id, NEW.subcontractor_org_id)
		IS DISTINCT FROM ROW(OLD.title_en, OLD.title_ar, OLD.spec_section, OLD.country_of_origin,
			OLD.drawing_ref, OLD.discipline_code, OLD.wbs_node_id, OLD.location_node_id,
			OLD.subcontractor_org_id) THEN
		RAISE EXCEPTION 'the content of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF v_recall THEN
		IF NEW.submitted_at IS NOT NULL OR NEW.workflow_instance_id IS NOT NULL THEN
			RAISE EXCEPTION 'a recall clears the submission' USING ERRCODE = 'check_violation';
		END IF;
	ELSIF ROW(NEW.submitted_at, NEW.workflow_instance_id, NEW.workflow_cycle)
		IS DISTINCT FROM ROW(OLD.submitted_at, OLD.workflow_instance_id, OLD.workflow_cycle) THEN
		RAISE EXCEPTION 'the submission of a revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_revisions_evidence" BEFORE UPDATE ON "submittal_revisions"
FOR EACH ROW EXECUTE FUNCTION "submittal_revision_is_evidence"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "submittals", "submittal_revisions" TO "pm_app";--> statement-breakpoint
-- What each uploaded file of a revision is: a part of the revision, frozen with it.
CREATE TABLE "submittal_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "submittal_files_role_valid" CHECK ("submittal_files"."role" in ('primary', 'datasheet', 'compliance_statement', 'test_report', 'sample_photo', 'supporting'))
);
--> statement-breakpoint
ALTER TABLE "submittal_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_files" ADD CONSTRAINT "submittal_files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_files" ADD CONSTRAINT "submittal_files_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_files" ADD CONSTRAINT "submittal_files_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_files" ADD CONSTRAINT "submittal_files_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_files_attachment_uq" ON "submittal_files" USING btree ("tenant_id","attachment_id");
--> statement-breakpoint
CREATE INDEX "submittal_files_revision_idx" ON "submittal_files" USING btree ("tenant_id","submittal_revision_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_files" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_files" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_files"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_files"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_files"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_files"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_files"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_files"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_files"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_files"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "submittal_files" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_files'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- The files of a revision are evidence with it: named only on a draft, only for an upload of that
-- revision by its own company. The share lock makes a submit and a change of files queue.
CREATE FUNCTION "submittal_file_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_row public.submittal_files;
	v_state text;
	v_owner uuid;
BEGIN
	IF TG_OP = 'DELETE' THEN
		v_row := OLD;
	ELSE
		v_row := NEW;
	END IF;
	SELECT r.state, r.owner_org_id INTO v_state, v_owner FROM public.submittal_revisions r
	WHERE r.tenant_id = v_row.tenant_id AND r.id = v_row.submittal_revision_id FOR SHARE;
	IF v_state IS DISTINCT FROM 'draft' THEN
		RAISE EXCEPTION 'the files of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'UPDATE' AND NEW.attachment_id IS DISTINCT FROM OLD.attachment_id THEN
		RAISE EXCEPTION 'a named file cannot be swapped for another' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP <> 'DELETE' AND NOT EXISTS (
		SELECT 1 FROM public.grt_attachments a
		WHERE a.tenant_id = v_row.tenant_id AND a.id = v_row.attachment_id
			AND a.record_type = 'submittal_revision' AND a.record_id = v_row.submittal_revision_id
			AND a.uploaded_org_id = v_owner
	) THEN
		RAISE EXCEPTION 'a file is named on its own revision, uploaded by its company' USING ERRCODE = 'check_violation';
	END IF;
	RETURN v_row;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_files_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "submittal_files"
FOR EACH ROW EXECUTE FUNCTION "submittal_file_follows_its_revision"();
--> statement-breakpoint
-- Uploading a file is preparing too, even when somebody else names it.
CREATE FUNCTION "submittal_file_counts_its_uploader"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	UPDATE public.submittal_revisions r
	SET contributor_ids = r.contributor_ids || a.uploaded_by
	FROM public.grt_attachments a
	WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.submittal_revision_id
		AND a.tenant_id = NEW.tenant_id AND a.id = NEW.attachment_id
		AND NOT (a.uploaded_by = ANY (r.contributor_ids));
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_files_count_uploader" AFTER INSERT ON "submittal_files"
	FOR EACH ROW EXECUTE FUNCTION "submittal_file_counts_its_uploader"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_files" TO "pm_app";--> statement-breakpoint
-- Which company each opened step of a review waits for, and the code letter it gave. Status, times
-- and outcome stay on the engine's row.
CREATE TABLE "submittal_review_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"stage_index" integer NOT NULL,
	"organisation_id" uuid NOT NULL,
	"code_letter" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_review_steps_code_valid" CHECK ("submittal_review_steps"."code_letter" ~ '^[A-Z0-9]{1,3}$')
);--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ADD CONSTRAINT "submittal_review_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ADD CONSTRAINT "submittal_review_steps_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ADD CONSTRAINT "submittal_review_steps_organisation_fk" FOREIGN KEY ("tenant_id","organisation_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_review_steps_step_uq" ON "submittal_review_steps" USING btree ("tenant_id","workflow_step_id");--> statement-breakpoint
CREATE INDEX "submittal_review_steps_revision_idx" ON "submittal_review_steps" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_review_steps" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_review_steps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_review_steps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_review_steps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_review_steps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_review_steps" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_review_steps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_review_steps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_review_steps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_review_steps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_review_steps" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_review_steps" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_review_steps" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "submittal_review_steps" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_review_steps'::regclass, 'submittal_revision', 'submittal_revision_id');--> statement-breakpoint
-- A step is recorded once; afterwards only its letter is filled in, once.
CREATE FUNCTION "submittal_review_step_is_evidence"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.code_letter IS NOT NULL
		OR to_jsonb(NEW) - 'code_letter' IS DISTINCT FROM to_jsonb(OLD) - 'code_letter' THEN
		RAISE EXCEPTION 'a recorded review step cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittal_review_steps_evidence" BEFORE UPDATE ON "submittal_review_steps"
	FOR EACH ROW EXECUTE FUNCTION "submittal_review_step_is_evidence"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "submittal_review_steps" TO "pm_app";--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_owner_uq" UNIQUE("tenant_id","project_id","owner_org_id","id");--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD COLUMN "source_submittal_revision_id" uuid;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_source_submittal_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","source_submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","owner_org_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- What a sheet answers is set when it is made: swapping it would move an approval to another sheet.
CREATE FUNCTION "drawing_revision_keeps_its_source"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.source_submittal_revision_id IS DISTINCT FROM OLD.source_submittal_revision_id THEN
		RAISE EXCEPTION 'the submittal behind a drawing revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "drawing_revisions_source" BEFORE UPDATE ON "drawing_revisions"
	FOR EACH ROW EXECUTE FUNCTION "drawing_revision_keeps_its_source"();
