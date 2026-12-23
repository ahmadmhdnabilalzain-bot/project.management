-- The readers of a submittal (ledger L-083), and `copy` as a grant that reads and never writes.
--
-- 1. Row policies: a company whose grant on a record is `copy` inserts, updates and deletes no row
--    of a submittal, of its files, review steps and marks, or of an approval of that record.
-- 2. Row policy: the step inside the originator's own company is read by the originator alone.
-- 3. grant_step_reviewer_access (0074): the company of an open step that holds `copy` gets
--    `reviewer` instead, so a reader who is later asked to act can.
-- 4. Each company has its own count of asking again for a document.
-- 5. Data: the readers get `copy` grants on the submittals that are there already. No other row
--    changes. No audit entry: the chain is written by the application alone.
-- Rollback/restore: DROP the policies `grt_copy_insert`, `grt_copy_update`, `grt_copy_delete` and
-- `internal_step_originator_read`, restore the function of 0074, drop the column `asks_by_org`, and
-- delete the `copy` rows of record types `submittal` and `submittal_revision`, which nothing else
-- writes.

ALTER TABLE "grt_workflow_decision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "markup_annotations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "markup_layers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_comments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_revisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_document_render_jobs" ADD COLUMN "asks_by_org" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "markup_annotations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_annotations"."tenant_id"
      and "record_party_grant"."project_id" = "markup_annotations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_annotations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "markup_annotations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_annotations"."tenant_id"
      and "record_party_grant"."project_id" = "markup_annotations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_annotations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "markup_annotations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_annotations"."tenant_id"
      and "record_party_grant"."project_id" = "markup_annotations"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_annotations"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "markup_layers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_layers"."tenant_id"
      and "record_party_grant"."project_id" = "markup_layers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_layers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "markup_layers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_layers"."tenant_id"
      and "record_party_grant"."project_id" = "markup_layers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_layers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "markup_layers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "markup_layers"."tenant_id"
      and "record_party_grant"."project_id" = "markup_layers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "markup_layers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "review_comments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "review_comments"."tenant_id"
      and "record_party_grant"."project_id" = "review_comments"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "review_comments"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "review_comments" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "review_comments"."tenant_id"
      and "record_party_grant"."project_id" = "review_comments"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "review_comments"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "review_comments" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "review_comments"."tenant_id"
      and "record_party_grant"."project_id" = "review_comments"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "review_comments"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_files" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_files"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_files"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_files"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_files" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_files"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_files"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_files"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_files" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_files"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_files"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_files"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "internal_step_originator_read" ON "submittal_review_steps" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (not ("submittal_review_steps"."step_key" in ('contractorCheck') and not exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
        and "record_party_grant"."grant_role" = 'originator'
    )));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_review_steps" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_review_steps" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_review_steps" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_review_steps"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_review_steps"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_review_steps"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_revisions"."project_id"
      and "record_party_grant"."record_type" = 'submittal'
      and "record_party_grant"."record_id" = "submittal_revisions"."submittal_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_revisions"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_revisions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_revisions"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_revisions"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_revisions"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittals"."tenant_id"
      and "record_party_grant"."project_id" = "submittals"."project_id"
      and "record_party_grant"."record_type" = 'submittal'
      and "record_party_grant"."record_id" = "submittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittals"."tenant_id"
      and "record_party_grant"."project_id" = "submittals"."project_id"
      and "record_party_grant"."record_type" = 'submittal'
      and "record_party_grant"."record_id" = "submittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittals"."tenant_id"
      and "record_party_grant"."project_id" = "submittals"."project_id"
      and "record_party_grant"."record_type" = 'submittal'
      and "record_party_grant"."record_id" = "submittals"."id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "grt_workflow_decision" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_decision"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_decision"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_decision"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_decision"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "grt_workflow_decision" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_decision"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_decision"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_decision"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_decision"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "grt_workflow_decision" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_decision"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_decision"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_decision"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_decision"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "grt_workflow_instance" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_instance"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_instance"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_instance"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_instance"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "grt_workflow_instance" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_instance"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_instance"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_instance"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_instance"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "grt_workflow_instance" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_instance"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_instance"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_instance"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_instance"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "grt_workflow_step" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_step"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_step"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_step"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_step"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "grt_workflow_step" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_step"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_step"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_step"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_step"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "grt_workflow_step" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_step"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_step"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_step"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_step"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "grt_workflow_timer" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_timer"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_timer"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_timer"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_timer"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "grt_workflow_timer" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_timer"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_timer"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_timer"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_timer"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "grt_workflow_timer" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_timer"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_timer"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_timer"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_timer"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "internal_decision_read" ON "grt_workflow_decision" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (not ("grt_workflow_decision"."step_key" in ('contractorCheck') and not not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "grt_workflow_decision"."tenant_id"
      and "record_party_grant"."project_id" = "grt_workflow_decision"."project_id"
      and "record_party_grant"."record_type" = "grt_workflow_decision"."record_type"
      and "record_party_grant"."record_id" = "grt_workflow_decision"."record_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  )));--> statement-breakpoint
SET LOCAL ROLE pm_grant_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "pm_grants"."grant_step_reviewer_access"(p_step_id uuid, p_record_type text, p_record_id uuid)
RETURNS TABLE (o_org_id uuid, o_changed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_caller uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	-- A deemed decision opens the next step from the timer's transaction (as grt_caller_may_write).
	v_system boolean := coalesce(nullif(current_setting('app.system_writer', true), '') = 'workflow_timer', false);
	v_step record;
	v_table regclass;
	v_column text;
	v_found boolean;
	v_holds boolean;
	v_originator boolean;
	v_orgs uuid[];
	v_inserted integer;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access needs a tenant, project and party scoped transaction' USING ERRCODE = 'GR001';
	END IF;
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'grant_step_reviewer_access needs a read committed transaction' USING ERRCODE = 'GR013';
	END IF;
	IF p_step_id IS NULL OR p_record_id IS NULL OR p_record_type IS NULL
		OR p_record_type !~ '^[a-z][a-z0-9_]{0,62}$' THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: invalid argument' USING ERRCODE = 'GR002';
	END IF;
	-- The lock of the project's grants (as grant_record_access in P-GRTX). The removal of a party's
	-- last appointment takes it alone, so the participant checks below see a removal that came first,
	-- and a removal that comes later revokes this grant.
	PERFORM pg_advisory_xact_lock_shared(hashtextextended('pm.grants.project:' || v_tenant::text || ':' || v_project::text, 0));
	IF NOT v_system AND NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_caller
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the calling organisation has no active participation with a login' USING ERRCODE = 'GR014';
	END IF;
	v_table := pm_grants.grt_record_table(p_record_type);
	IF v_table IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: record type % is not a declared GRT table', p_record_type USING ERRCODE = 'GR003';
	END IF;
	PERFORM pg_advisory_xact_lock(hashtextextended('pm.grants:' || v_tenant::text || ':' || p_record_type || ':' || p_record_id::text, 0));
	EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r WHERE r.tenant_id = $1 AND r.project_id = $2 AND r.id = $3)', v_table)
		INTO v_found USING v_tenant, v_project, p_record_id;
	SELECT coalesce(bool_or(true), false), coalesce(bool_or(g.grant_role = 'originator'), false)
	INTO v_holds, v_originator
	FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project
		AND g.record_type = p_record_type AND g.record_id = p_record_id AND g.org_id = v_caller;
	-- One answer for a record that is missing and one the caller holds no grant on.
	IF NOT v_found OR NOT v_holds THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: record not found' USING ERRCODE = 'GR004';
	END IF;
	-- The open step of an approval that is open, in that approval's current cycle.
	SELECT s.instance_id, s.cycle, s.stage_index, s.candidates, s.record_type, s.record_id INTO v_step
	FROM public.grt_workflow_step s
	JOIN public.grt_workflow_instance i
		ON i.tenant_id = s.tenant_id AND i.project_id = s.project_id AND i.id = s.instance_id
	WHERE s.tenant_id = v_tenant AND s.project_id = v_project AND s.id = p_step_id
		AND s.status = 'open' AND i.status = 'open' AND i.cycle = s.cycle;
	v_found := FOUND;
	-- The record of the instance itself, or a record type declared as a part of it.
	IF v_found AND NOT (p_record_type = v_step.record_type AND p_record_id = v_step.record_id) THEN
		SELECT split_part(encode(t.tgargs, 'escape'), E'\\000', 2) INTO v_column
		FROM pg_catalog.pg_trigger t
		WHERE t.tgrelid = v_table AND t.tgname = 'grt_record_parent' AND NOT t.tgisinternal
			AND split_part(encode(t.tgargs, 'escape'), E'\\000', 1) = v_step.record_type;
		v_found := false;
		IF v_column IS NOT NULL THEN
			EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s r WHERE r.tenant_id = $1 AND r.project_id = $2 AND r.id = $3 AND r.%I = $4)', v_table, v_column)
				INTO v_found USING v_tenant, v_project, p_record_id, v_step.record_id;
		END IF;
	END IF;
	IF NOT v_found THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: not an open step of this record' USING ERRCODE = 'GR016';
	END IF;
	-- Anyone can file a part of their own under a record they cannot see and be its originator. So a
	-- part is passed on only by a company that holds the record under review too. The answer is the
	-- one for any step that is not open, so it tells nothing about the step either.
	IF NOT (p_record_type = v_step.record_type AND p_record_id = v_step.record_id) AND NOT EXISTS (
		SELECT 1 FROM public.record_party_grant g
		WHERE g.tenant_id = v_tenant AND g.project_id = v_project
			AND g.record_type = v_step.record_type AND g.record_id = v_step.record_id AND g.org_id = v_caller
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: not an open step of this record' USING ERRCODE = 'GR016';
	END IF;
	SELECT array_agg(DISTINCT (c ->> 'organisationId')::uuid) INTO v_orgs
	FROM jsonb_array_elements(v_step.candidates) AS c;
	-- The originator, or a company that really decided an earlier stage of this cycle. Being one of a
	-- step's candidates is not deciding, and a sibling step is not an earlier one.
	-- Nothing is passed on when the step's company holds the record already with a grant that lets
	-- it act: the statements below then change nothing. So a step can be reassigned by its own company
	-- and by the host. A company that holds `copy` alone is still to be given the step's role.
	IF NOT v_originator AND NOT EXISTS (
		SELECT 1 FROM public.record_party_grant g
		WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.record_type = p_record_type
			AND g.record_id = p_record_id AND cardinality(v_orgs) = 1 AND g.org_id = v_orgs[1]
			AND g.grant_role <> 'copy'
	) AND NOT EXISTS (
		SELECT 1 FROM public.grt_workflow_decision dc
		JOIN public.grt_workflow_step d
			ON d.tenant_id = dc.tenant_id AND d.project_id = dc.project_id AND d.id = dc.step_id
		WHERE dc.tenant_id = v_tenant AND dc.project_id = v_project
			AND dc.actor_organisation_id = v_caller AND d.instance_id = v_step.instance_id
			AND d.cycle = v_step.cycle AND d.stage_index < v_step.stage_index
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the calling organisation may not pass the record on' USING ERRCODE = 'GR005';
	END IF;
	IF coalesce(cardinality(v_orgs), 0) <> 1 OR v_orgs[1] IS NULL THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the step does not name exactly one organisation' USING ERRCODE = 'GR017';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_orgs[1]
			AND p.status = 'active' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the organisation of the step is not an active participant' USING ERRCODE = 'GR006';
	END IF;
	IF NOT EXISTS (
		SELECT 1 FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.organisation_id = v_orgs[1]
			AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
	) THEN
		RAISE EXCEPTION 'grant_step_reviewer_access: the organisation of the step has no login' USING ERRCODE = 'GR012';
	END IF;
	-- A `copy` grant reads only, so the company of a step trades it for `reviewer`. Any other role
	-- is kept: nothing to widen.
	DELETE FROM public.record_party_grant g
	WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.record_type = p_record_type
		AND g.record_id = p_record_id AND g.org_id = v_orgs[1] AND g.grant_role = 'copy';
	INSERT INTO public.record_party_grant (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
	VALUES (v_tenant, v_project, p_record_type, p_record_id, v_orgs[1], 'reviewer', v_caller)
	ON CONFLICT (tenant_id, project_id, record_type, record_id, org_id) DO NOTHING;
	GET DIAGNOSTICS v_inserted = ROW_COUNT;
	RETURN QUERY SELECT v_orgs[1], v_inserted = 1;
END;
$$;--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
-- Data. The tables are FORCE ROW LEVEL SECURITY and their owner has no BYPASSRLS, so FORCE is
-- lifted and put back in this same transaction (as in 0019): the whole migration is one
-- transaction, and ALTER TABLE ... NO FORCE holds an ACCESS EXCLUSIVE lock to its end. Do not split
-- this file. A grant that exists is kept, so a company that reviews stays `reviewer`, and running
-- these statements again adds nothing.
ALTER TABLE "record_party_grant" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittals" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "responsibility_rows" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trade" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "record_party_grant"
  ("tenant_id", "project_id", "record_type", "record_id", "org_id", "grant_role", "granted_by_org_id")
SELECT DISTINCT r.tenant_id, r.project_id, record.record_type, record.record_id,
  p.organisation_id, 'copy', r.owner_org_id
FROM submittals s
JOIN submittal_revisions r ON r.tenant_id = s.tenant_id AND r.submittal_id = s.id
CROSS JOIN LATERAL (VALUES ('submittal', s.id), ('submittal_revision', r.id))
  AS record(record_type, record_id)
JOIN participants p ON p.tenant_id = r.tenant_id AND p.project_id = r.project_id
WHERE s.deleted_at IS NULL
  -- The kinds without prices.
  AND s.kind IN ('mas', 'shop_drawing')
  AND r.state NOT IN ('draft', 'discarded')
  -- It reached the consultant: a step other than the contractor's own check opened.
  AND EXISTS (
    SELECT 1 FROM submittal_review_steps step
    WHERE step.tenant_id = r.tenant_id AND step.submittal_revision_id = r.id
      AND step.step_key <> 'contractorCheck'
  )
  -- Nothing is passed on for a sender that is suspended or removed.
  AND EXISTS (
    SELECT 1 FROM participants sender
    WHERE sender.tenant_id = r.tenant_id AND sender.project_id = r.project_id
      AND sender.organisation_id = r.owner_org_id AND sender.status = 'active'
      AND sender.access_mode = 'user' AND sender.deleted_at IS NULL
  )
  AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
  AND CASE
    WHEN p.party_type IN ('developer', 'pmc', 'cost_consultant', 'lead_consultant',
      'supervision_consultant') THEN true
    -- A design office reads the trades it answers for on this project.
    WHEN p.party_type IN ('mep_consultant', 'design_subconsultant') THEN EXISTS (
      SELECT 1 FROM responsibility_rows answers
      JOIN trade t ON t.tenant_id = answers.tenant_id AND t.id = answers.trade_id
      WHERE answers.tenant_id = p.tenant_id AND answers.project_id = p.project_id
        AND answers.responsible_participant_id = p.id AND answers.status = 'active'
        AND answers.deleted_at IS NULL AND t.code = lower(r.discipline_code)
    )
    ELSE false
  END
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "responsibility_rows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trade" FORCE ROW LEVEL SECURITY;
