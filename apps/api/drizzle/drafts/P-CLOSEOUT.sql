-- P-CLOSEOUT (U-46): answers to the comments and marks of a review, and the verdicts on them
-- (docs/design/comment-closeout.md). Generated from closeout.schema.ts, then the triggers.
-- Restore: in one transaction, before any verdict is sealed: drop the three tables, the trigger
-- `submittal_files_leave_answers` and the functions below. After one is sealed, restore the
-- pre-migration backup, because it is part of a review.
CREATE TABLE "submittal_point_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"comment_id" uuid,
	"annotation_id" uuid,
	"author_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"response" text NOT NULL,
	"body" text NOT NULL,
	"attachment_id" uuid,
	"page_no" integer,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_point_answers_one_point" CHECK (num_nonnulls("submittal_point_answers"."comment_id", "submittal_point_answers"."annotation_id") = 1),
	CONSTRAINT "submittal_point_answers_response_valid" CHECK ("submittal_point_answers"."response" in ('done', 'not_done')),
	CONSTRAINT "submittal_point_answers_page_valid" CHECK ("submittal_point_answers"."page_no" between 1 and 2000),
	CONSTRAINT "submittal_point_answers_row_version_positive" CHECK ("submittal_point_answers"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittal_point_verdict_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"comment_id" uuid,
	"annotation_id" uuid,
	"workflow_step_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"note" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "submittal_point_verdict_drafts_one_point" CHECK (num_nonnulls("submittal_point_verdict_drafts"."comment_id", "submittal_point_verdict_drafts"."annotation_id") = 1),
	CONSTRAINT "submittal_point_verdict_drafts_valid" CHECK ("submittal_point_verdict_drafts"."verdict" in ('close', 'reopen')),
	CONSTRAINT "submittal_point_verdict_drafts_row_version_positive" CHECK ("submittal_point_verdict_drafts"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "submittal_point_verdicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"comment_id" uuid,
	"annotation_id" uuid,
	"workflow_step_id" uuid NOT NULL,
	"author_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"note" text,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_point_verdicts_one_point" CHECK (num_nonnulls("submittal_point_verdicts"."comment_id", "submittal_point_verdicts"."annotation_id") = 1),
	CONSTRAINT "submittal_point_verdicts_valid" CHECK ("submittal_point_verdicts"."verdict" in ('close', 'reopen'))
);
--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_comment_id_review_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."review_comments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_annotation_id_markup_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."markup_annotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_org_fk" FOREIGN KEY ("tenant_id","author_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_answers" ADD CONSTRAINT "submittal_point_answers_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_comment_id_review_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."review_comments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_annotation_id_markup_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."markup_annotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" ADD CONSTRAINT "submittal_point_verdict_drafts_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_comment_id_review_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."review_comments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_annotation_id_markup_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."markup_annotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_org_fk" FOREIGN KEY ("tenant_id","author_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" ADD CONSTRAINT "submittal_point_verdicts_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_answers_comment_uq" ON "submittal_point_answers" USING btree ("tenant_id","submittal_revision_id","comment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_answers_annotation_uq" ON "submittal_point_answers" USING btree ("tenant_id","submittal_revision_id","annotation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_verdict_drafts_comment_uq" ON "submittal_point_verdict_drafts" USING btree ("tenant_id","workflow_step_id","comment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_verdict_drafts_annotation_uq" ON "submittal_point_verdict_drafts" USING btree ("tenant_id","workflow_step_id","annotation_id");--> statement-breakpoint
CREATE INDEX "submittal_point_verdict_drafts_step_idx" ON "submittal_point_verdict_drafts" USING btree ("tenant_id","workflow_step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_verdicts_comment_uq" ON "submittal_point_verdicts" USING btree ("tenant_id","workflow_step_id","comment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "submittal_point_verdicts_annotation_uq" ON "submittal_point_verdicts" USING btree ("tenant_id","workflow_step_id","annotation_id");--> statement-breakpoint
CREATE INDEX "submittal_point_verdicts_revision_idx" ON "submittal_point_verdicts" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_point_answers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_point_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_point_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_point_answers" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_point_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_point_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_point_answers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_point_answers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_point_answers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_point_answers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_point_answers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_point_answers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_point_answers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_point_answers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_point_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_point_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_point_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_point_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_point_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_point_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_answers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_answers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_answers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "answer_own_org_insert" ON "submittal_point_answers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("submittal_point_answers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "answer_own_org_update" ON "submittal_point_answers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("submittal_point_answers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("submittal_point_answers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "answer_own_org_delete" ON "submittal_point_answers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ("submittal_point_answers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_point_verdict_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_point_verdict_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_verdict_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_point_verdict_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_verdict_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "submittal_point_verdict_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_point_verdict_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("submittal_point_verdict_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_point_verdict_drafts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_point_verdict_drafts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_point_verdict_drafts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_point_verdicts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_point_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_verdicts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_point_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_point_verdicts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_point_verdicts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_point_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_point_verdicts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_point_verdicts"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_point_verdicts"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_point_verdicts"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_point_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_point_verdicts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_point_verdicts"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_point_verdicts"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_point_verdicts"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_point_verdicts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_point_verdicts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_point_verdicts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_point_verdicts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_verdicts"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_verdicts"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_verdicts"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_point_verdicts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_verdicts"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_verdicts"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_verdicts"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_point_verdicts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_point_verdicts"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_point_verdicts"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_point_verdicts"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));--> statement-breakpoint
CREATE POLICY "sealed_released" ON "submittal_point_verdicts" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "submittal_point_verdicts"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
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
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);--> statement-breakpoint
CREATE POLICY "sealed_own_org" ON "submittal_point_verdicts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("submittal_point_verdicts"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "submittal_point_verdict_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_point_answers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_point_answers'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
ALTER TABLE "submittal_point_verdicts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_point_verdicts'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- A point is a comment or mark of the same submittal, made on an earlier revision of it.
CREATE FUNCTION "submittal_point_is_of_an_earlier_revision"(p_tenant uuid, p_revision uuid, p_comment uuid, p_annotation uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT EXISTS (
		SELECT 1 FROM public.submittal_revisions here
		JOIN public.submittal_revisions made
			ON made.tenant_id = here.tenant_id AND made.submittal_id = here.submittal_id
			AND made.revision_no < here.revision_no
		WHERE here.tenant_id = p_tenant AND here.id = p_revision AND (
			EXISTS (SELECT 1 FROM public.review_comments c
				WHERE c.tenant_id = made.tenant_id AND c.submittal_revision_id = made.id AND c.id = p_comment)
			OR EXISTS (SELECT 1 FROM public.markup_annotations a
				WHERE a.tenant_id = made.tenant_id AND a.submittal_revision_id = made.id AND a.id = p_annotation)
		)
	);
$$;
--> statement-breakpoint
-- An answer changes only while its revision is a draft of its own company. The share lock makes
-- a submit and an answer queue.
CREATE FUNCTION "submittal_answer_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_row public.submittal_point_answers;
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
		RAISE EXCEPTION 'the answers of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	IF NEW.author_org_id IS DISTINCT FROM v_owner THEN
		RAISE EXCEPTION 'only the submitting company answers' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'UPDATE' AND (NEW.submittal_revision_id, NEW.comment_id, NEW.annotation_id)
		IS DISTINCT FROM (OLD.submittal_revision_id, OLD.comment_id, OLD.annotation_id) THEN
		RAISE EXCEPTION 'an answer stays with its point' USING ERRCODE = 'check_violation';
	END IF;
	IF NOT public.submittal_point_is_of_an_earlier_revision(
		NEW.tenant_id, NEW.submittal_revision_id, NEW.comment_id, NEW.annotation_id) THEN
		RAISE EXCEPTION 'an answer is to a point of an earlier revision' USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.attachment_id IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.submittal_files f
		WHERE f.tenant_id = NEW.tenant_id AND f.attachment_id = NEW.attachment_id
			AND f.submittal_revision_id = NEW.submittal_revision_id
	) THEN
		RAISE EXCEPTION 'an answer names a file of its own revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_point_answers_revision" BEFORE INSERT OR UPDATE OR DELETE ON "submittal_point_answers"
	FOR EACH ROW EXECUTE FUNCTION "submittal_answer_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "submittal_point_answers_bump_row_version" BEFORE UPDATE ON "submittal_point_answers"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_point_answers" TO "pm_app";
--> statement-breakpoint
-- A file taken off the draft leaves the answer's words and no dangling name.
CREATE FUNCTION "submittal_file_leaves_its_answers"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	UPDATE public.submittal_point_answers a SET attachment_id = NULL, page_no = NULL
	WHERE a.tenant_id = OLD.tenant_id AND a.submittal_revision_id = OLD.submittal_revision_id
		AND a.attachment_id = OLD.attachment_id;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_files_leave_answers" AFTER DELETE ON "submittal_files"
	FOR EACH ROW EXECUTE FUNCTION "submittal_file_leaves_its_answers"();
--> statement-breakpoint
-- A verdict draft is written only while its step is not yet sealed, about an earlier point.
CREATE FUNCTION "submittal_verdict_draft_follows_its_step"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM 1 FROM public.submittal_review_steps s
	WHERE s.tenant_id = NEW.tenant_id AND s.workflow_step_id = NEW.workflow_step_id
		AND s.submittal_revision_id = NEW.submittal_revision_id AND s.sealed_at IS NULL
		AND s.code_letter IS NULL AND s.organisation_id = NEW.owner_org_id
		AND s.step_key <> 'contractorCheck'
	FOR SHARE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'the step of this verdict has been decided' USING ERRCODE = 'check_violation';
	END IF;
	IF NOT public.submittal_point_is_of_an_earlier_revision(
		NEW.tenant_id, NEW.submittal_revision_id, NEW.comment_id, NEW.annotation_id) THEN
		RAISE EXCEPTION 'a verdict is on a point of an earlier revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_point_verdict_drafts_step" BEFORE INSERT OR UPDATE ON "submittal_point_verdict_drafts"
	FOR EACH ROW EXECUTE FUNCTION "submittal_verdict_draft_follows_its_step"();
--> statement-breakpoint
CREATE TRIGGER "submittal_point_verdict_drafts_bump_row_version" BEFORE UPDATE ON "submittal_point_verdict_drafts"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_point_verdict_drafts" TO "pm_app";
--> statement-breakpoint
-- A verdict is sealed only by the decision of its step, and never changes after.
CREATE FUNCTION "submittal_verdict_is_sealed_by_its_decision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.submittal_review_steps s
		WHERE s.tenant_id = NEW.tenant_id AND s.workflow_step_id = NEW.workflow_step_id
			AND s.submittal_revision_id = NEW.submittal_revision_id
			AND s.organisation_id = NEW.author_org_id
			AND s.sealed_at = transaction_timestamp()
	) THEN
		RAISE EXCEPTION 'a verdict is sealed only by the decision of its step' USING ERRCODE = 'check_violation';
	END IF;
	NEW.sealed_at := transaction_timestamp();
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_point_verdicts_sealing" BEFORE INSERT ON "submittal_point_verdicts"
	FOR EACH ROW EXECUTE FUNCTION "submittal_verdict_is_sealed_by_its_decision"();
--> statement-breakpoint
CREATE TRIGGER "submittal_point_verdicts_sealed" BEFORE UPDATE OR DELETE ON "submittal_point_verdicts"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "submittal_point_verdicts_no_truncate" BEFORE TRUNCATE ON "submittal_point_verdicts"
	FOR EACH STATEMENT EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "submittal_point_verdicts" TO "pm_app";
