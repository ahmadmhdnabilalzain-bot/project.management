-- M02-6a (design 02 §2.5.1, §2.5.1b): more kinds of submittal, and the index of specification sections.
-- Restore: before the first row of a new kind or of `spec_sections`, in one transaction: drop the three
-- new columns of `submittal_revisions`, restore `submittal_revision_is_evidence()` of 0058, drop
-- `spec_sections`, put back the two former CHECK lists and the `sealed_released` policies of 0082 and
-- 0093.
CREATE TABLE "spec_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"section_no" text NOT NULL,
	"title_en" text NOT NULL,
	"title_ar" text,
	"division" text,
	"status" text DEFAULT 'active' NOT NULL,
	"source" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "spec_sections_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "spec_sections_number_length" CHECK (length("spec_sections"."section_no") between 1 and 32),
	CONSTRAINT "spec_sections_number_written" CHECK (regexp_replace("spec_sections"."section_no", '[\s\u00a0.]', '', 'g') <> ''),
	CONSTRAINT "spec_sections_title_present" CHECK (btrim("spec_sections"."title_en") <> ''),
	CONSTRAINT "spec_sections_status_valid" CHECK ("spec_sections"."status" in ('active', 'retired')),
	CONSTRAINT "spec_sections_source_valid" CHECK ("spec_sections"."source" in ('imported', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "spec_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- One number however it is written: without spaces and dots.
CREATE UNIQUE INDEX "spec_sections_number_uq" ON "spec_sections" USING btree ("tenant_id","project_id",regexp_replace("section_no", '[\s\u00a0.]', '', 'g'));--> statement-breakpoint
ALTER TABLE "submittal_files" DROP CONSTRAINT "submittal_files_role_valid";--> statement-breakpoint
ALTER TABLE "submittals" DROP CONSTRAINT "submittals_kind_valid";--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "activity_node_id" uuid;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "spec_section_id" uuid;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "sample_description" text;--> statement-breakpoint
ALTER TABLE "spec_sections" ADD CONSTRAINT "spec_sections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_sections" ADD CONSTRAINT "spec_sections_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_sections" ADD CONSTRAINT "spec_sections_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_sections" ADD CONSTRAINT "spec_sections_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spec_sections" ADD CONSTRAINT "spec_sections_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_activity_fk" FOREIGN KEY ("tenant_id","project_id","activity_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_spec_section_fk" FOREIGN KEY ("tenant_id","project_id","spec_section_id") REFERENCES "public"."spec_sections"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submittal_revisions_spec_section_idx" ON "submittal_revisions" USING btree ("tenant_id","project_id","spec_section_id");--> statement-breakpoint
ALTER TABLE "submittal_files" ADD CONSTRAINT "submittal_files_role_valid" CHECK ("submittal_files"."role" in ('primary', 'datasheet', 'compliance_statement', 'test_report', 'sample_photo', 'hazard_summary', 'sample_submitted', 'supporting'));--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_kind_valid" CHECK ("submittals"."kind" in ('mas', 'shop_drawing', 'method_statement', 'rams', 'drawing', 'specification', 'material_sample'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "spec_sections" AS PERMISSIVE FOR ALL TO "pm_app" USING ("spec_sections"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "spec_sections"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("spec_sections"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "spec_sections"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "spec_sections" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "spec_sections" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "spec_sections" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "index_keeper_insert" ON "spec_sections" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('developer', 'pmc', 'lead_consultant') and p.status <> 'removed' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "index_keeper_update" ON "spec_sections" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('developer', 'pmc', 'lead_consultant') and p.status <> 'removed' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "spec_sections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER "spec_sections_bump_row_version" BEFORE UPDATE ON "spec_sections"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "spec_sections" TO "pm_app";--> statement-breakpoint
-- The three new columns are part of what a sent revision may no longer change.
CREATE OR REPLACE FUNCTION "submittal_revision_is_evidence"() RETURNS trigger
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
			NEW.discipline_code, NEW.wbs_node_id, NEW.location_node_id, NEW.subcontractor_org_id,
			NEW.activity_node_id, NEW.spec_section_id, NEW.sample_description)
		IS DISTINCT FROM ROW(OLD.title_en, OLD.title_ar, OLD.spec_section, OLD.country_of_origin,
			OLD.drawing_ref, OLD.discipline_code, OLD.wbs_node_id, OLD.location_node_id,
			OLD.subcontractor_org_id, OLD.activity_node_id, OLD.spec_section_id,
			OLD.sample_description) THEN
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
$$;
--> statement-breakpoint
-- Its read rule changes (RLS is already on).
ALTER TABLE "markup_annotations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER POLICY "sealed_released" ON "markup_annotations" USING (case when "markup_annotations"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
      select 1 from "submittal_review_steps"
        join "submittal_revisions"
          on "submittal_revisions"."tenant_id" = "submittal_review_steps"."tenant_id"
         and "submittal_revisions"."id" = "submittal_review_steps"."submittal_revision_id"
      where "submittal_review_steps"."tenant_id" = "markup_annotations"."tenant_id"
        and "submittal_review_steps"."workflow_step_id" = "markup_annotations"."workflow_step_id"
        and "submittal_review_steps"."step_key" not in ('contractorCheck')
        and case when (case when "submittal_revisions"."state" = 'withdrawn' then exists (
          select 1 from "submittal_review_steps" "back"
          where "back"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "back"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "back"."code_letter" in ('C', 'D')
            and not exists (
              select 1 from "submittal_review_steps" "beside"
              where "beside"."tenant_id" = "back"."tenant_id"
                and "beside"."submittal_revision_id" = "back"."submittal_revision_id"
                and "beside"."stage_index" = "back"."stage_index"
                and "beside"."code_letter" is null
            )
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);
--> statement-breakpoint
-- Its read rule changes (RLS is already on).
ALTER TABLE "markup_layers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER POLICY "sealed_released" ON "markup_layers" USING (case when "markup_layers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
      select 1 from "submittal_review_steps"
        join "submittal_revisions"
          on "submittal_revisions"."tenant_id" = "submittal_review_steps"."tenant_id"
         and "submittal_revisions"."id" = "submittal_review_steps"."submittal_revision_id"
      where "submittal_review_steps"."tenant_id" = "markup_layers"."tenant_id"
        and "submittal_review_steps"."workflow_step_id" = "markup_layers"."workflow_step_id"
        and "submittal_review_steps"."step_key" not in ('contractorCheck')
        and case when (case when "submittal_revisions"."state" = 'withdrawn' then exists (
          select 1 from "submittal_review_steps" "back"
          where "back"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "back"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "back"."code_letter" in ('C', 'D')
            and not exists (
              select 1 from "submittal_review_steps" "beside"
              where "beside"."tenant_id" = "back"."tenant_id"
                and "beside"."submittal_revision_id" = "back"."submittal_revision_id"
                and "beside"."stage_index" = "back"."stage_index"
                and "beside"."code_letter" is null
            )
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);
--> statement-breakpoint
-- Its read rule changes (RLS is already on).
ALTER TABLE "review_comments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER POLICY "sealed_released" ON "review_comments" USING (case when "review_comments"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
      select 1 from "submittal_review_steps"
        join "submittal_revisions"
          on "submittal_revisions"."tenant_id" = "submittal_review_steps"."tenant_id"
         and "submittal_revisions"."id" = "submittal_review_steps"."submittal_revision_id"
      where "submittal_review_steps"."tenant_id" = "review_comments"."tenant_id"
        and "submittal_review_steps"."workflow_step_id" = "review_comments"."workflow_step_id"
        and "submittal_review_steps"."step_key" not in ('contractorCheck')
        and case when (case when "submittal_revisions"."state" = 'withdrawn' then exists (
          select 1 from "submittal_review_steps" "back"
          where "back"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "back"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "back"."code_letter" in ('C', 'D')
            and not exists (
              select 1 from "submittal_review_steps" "beside"
              where "beside"."tenant_id" = "back"."tenant_id"
                and "beside"."submittal_revision_id" = "back"."submittal_revision_id"
                and "beside"."stage_index" = "back"."stage_index"
                and "beside"."code_letter" is null
            )
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);
--> statement-breakpoint
-- Its read rule changes (RLS is already on).
ALTER TABLE "submittal_point_verdicts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER POLICY "sealed_released" ON "submittal_point_verdicts" USING (case when "submittal_point_verdicts"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
      select 1 from "submittal_review_steps"
        join "submittal_revisions"
          on "submittal_revisions"."tenant_id" = "submittal_review_steps"."tenant_id"
         and "submittal_revisions"."id" = "submittal_review_steps"."submittal_revision_id"
      where "submittal_review_steps"."tenant_id" = "submittal_point_verdicts"."tenant_id"
        and "submittal_review_steps"."workflow_step_id" = "submittal_point_verdicts"."workflow_step_id"
        and "submittal_review_steps"."step_key" not in ('contractorCheck')
        and case when (case when "submittal_revisions"."state" = 'withdrawn' then exists (
          select 1 from "submittal_review_steps" "back"
          where "back"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "back"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "back"."code_letter" in ('C', 'D')
            and not exists (
              select 1 from "submittal_review_steps" "beside"
              where "beside"."tenant_id" = "back"."tenant_id"
                and "beside"."submittal_revision_id" = "back"."submittal_revision_id"
                and "beside"."stage_index" = "back"."stage_index"
                and "beside"."code_letter" is null
            )
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);
