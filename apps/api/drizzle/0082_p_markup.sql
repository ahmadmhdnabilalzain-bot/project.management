-- P-MARKUP (M02-3a): markup layers and review comments of a submittal revision
-- (docs/design/markup-and-stamps.md). Drafts are PRV; a decision copies those of its step into the
-- sealed tables, GRT children of the revision. Generated from markup.schema.ts, then the triggers.
-- Restore: in one transaction, before any row is sealed: drop the five tables, the triggers
-- `submittal_review_steps_opens_sealing` and `grt_document_jobs_page_count`, the columns
-- `submittal_review_steps.sealed_at` and `grt_document_jobs.page_count` and the functions
-- below. After a row is sealed, restore the pre-migration backup, because it is part of a review.
CREATE TABLE "markup_annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"author_org_id" uuid NOT NULL,
	"layer_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"page_no" integer NOT NULL,
	"kind" text NOT NULL,
	"geometry" jsonb NOT NULL,
	"text" text,
	CONSTRAINT "markup_annotations_kind_valid" CHECK ("markup_annotations"."kind" in ('pen', 'highlight', 'rectangle', 'cloud', 'arrow', 'text', 'callout')),
	CONSTRAINT "markup_annotations_page_valid" CHECK ("markup_annotations"."page_no" between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "markup_annotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "markup_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"document" jsonb NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "markup_drafts_row_version_positive" CHECK ("markup_drafts"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "markup_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "markup_layers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"author_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"canonical_sha256" text NOT NULL,
	"colour_token" text NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "markup_layers_part_uq" UNIQUE("tenant_id","id","submittal_revision_id","workflow_step_id","author_org_id"),
	CONSTRAINT "markup_layers_sha256_format" CHECK ("markup_layers"."canonical_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "markup_layers_colour_valid" CHECK ("markup_layers"."colour_token" in ('markup-1', 'markup-2', 'markup-3', 'markup-4', 'markup-5', 'markup-6'))
);
--> statement-breakpoint
ALTER TABLE "markup_layers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "review_comment_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"lang" text NOT NULL,
	"anchor_attachment_id" uuid,
	"anchor_page" integer,
	"anchor_x" integer,
	"anchor_y" integer,
	"requires_action" boolean,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_comment_drafts_lang_valid" CHECK ("review_comment_drafts"."lang" in ('en', 'ar')),
	CONSTRAINT "review_comment_drafts_anchor_whole" CHECK (num_nonnulls("review_comment_drafts"."anchor_attachment_id", "review_comment_drafts"."anchor_page", "review_comment_drafts"."anchor_x", "review_comment_drafts"."anchor_y") in (0, 4)),
	CONSTRAINT "review_comment_drafts_anchor_on_page" CHECK ("review_comment_drafts"."anchor_page" between 1 and 2000 and "review_comment_drafts"."anchor_x" between 0 and 1000000 and "review_comment_drafts"."anchor_y" between 0 and 1000000),
	CONSTRAINT "review_comment_drafts_row_version_positive" CHECK ("review_comment_drafts"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "review_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"workflow_step_id" uuid NOT NULL,
	"author_org_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"lang" text NOT NULL,
	"anchor_attachment_id" uuid,
	"anchor_page" integer,
	"anchor_x" integer,
	"anchor_y" integer,
	"requires_action" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_comments_lang_valid" CHECK ("review_comments"."lang" in ('en', 'ar')),
	CONSTRAINT "review_comments_anchor_whole" CHECK (num_nonnulls("review_comments"."anchor_attachment_id", "review_comments"."anchor_page", "review_comments"."anchor_x", "review_comments"."anchor_y") in (0, 4)),
	CONSTRAINT "review_comments_anchor_on_page" CHECK ("review_comments"."anchor_page" between 1 and 2000 and "review_comments"."anchor_x" between 0 and 1000000 and "review_comments"."anchor_y" between 0 and 1000000)
);
--> statement-breakpoint
ALTER TABLE "review_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" ADD COLUMN "sealed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "markup_annotations" ADD CONSTRAINT "markup_annotations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_annotations" ADD CONSTRAINT "markup_annotations_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_annotations" ADD CONSTRAINT "markup_annotations_layer_fk" FOREIGN KEY ("tenant_id","layer_id","submittal_revision_id","workflow_step_id","author_org_id") REFERENCES "public"."markup_layers"("tenant_id","id","submittal_revision_id","workflow_step_id","author_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_drafts" ADD CONSTRAINT "markup_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_drafts" ADD CONSTRAINT "markup_drafts_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_drafts" ADD CONSTRAINT "markup_drafts_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_drafts" ADD CONSTRAINT "markup_drafts_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_drafts" ADD CONSTRAINT "markup_drafts_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_layers" ADD CONSTRAINT "markup_layers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_layers" ADD CONSTRAINT "markup_layers_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_layers" ADD CONSTRAINT "markup_layers_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_layers" ADD CONSTRAINT "markup_layers_author_org_fk" FOREIGN KEY ("tenant_id","author_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "markup_layers" ADD CONSTRAINT "markup_layers_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_anchor_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("anchor_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_anchor_attachment_id_grt_attachments_id_fk" FOREIGN KEY ("anchor_attachment_id") REFERENCES "public"."grt_attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_author_org_fk" FOREIGN KEY ("tenant_id","author_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_author_fk" FOREIGN KEY ("tenant_id","author_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "markup_annotations_order_uq" ON "markup_annotations" USING btree ("tenant_id","layer_id","sort_order");--> statement-breakpoint
CREATE INDEX "markup_annotations_revision_idx" ON "markup_annotations" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE UNIQUE INDEX "markup_drafts_layer_uq" ON "markup_drafts" USING btree ("tenant_id","attachment_id","author_user_id","workflow_step_id");--> statement-breakpoint
CREATE INDEX "markup_drafts_step_idx" ON "markup_drafts" USING btree ("tenant_id","workflow_step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "markup_layers_layer_uq" ON "markup_layers" USING btree ("tenant_id","attachment_id","author_user_id","workflow_step_id");--> statement-breakpoint
CREATE INDEX "markup_layers_revision_idx" ON "markup_layers" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE INDEX "review_comment_drafts_revision_idx" ON "review_comment_drafts" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE INDEX "review_comments_revision_idx" ON "review_comments" USING btree ("tenant_id","submittal_revision_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "markup_annotations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("markup_annotations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_annotations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("markup_annotations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_annotations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "markup_annotations" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("markup_annotations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "markup_annotations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "markup_annotations"."tenant_id"
        and "record_party_grant"."project_id" = "markup_annotations"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "markup_annotations"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("markup_annotations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "markup_annotations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "markup_annotations"."tenant_id"
        and "record_party_grant"."project_id" = "markup_annotations"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "markup_annotations"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "markup_annotations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "markup_annotations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "markup_annotations" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "sealed_released" ON "markup_annotations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "markup_annotations"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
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
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);--> statement-breakpoint
CREATE POLICY "sealed_own_org" ON "markup_annotations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("markup_annotations"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "markup_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("markup_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("markup_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "markup_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("markup_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("markup_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "markup_drafts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "markup_drafts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "markup_drafts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "markup_layers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("markup_layers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_layers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("markup_layers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "markup_layers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "markup_layers" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("markup_layers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "markup_layers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "markup_layers"."tenant_id"
        and "record_party_grant"."project_id" = "markup_layers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "markup_layers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("markup_layers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "markup_layers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "markup_layers"."tenant_id"
        and "record_party_grant"."project_id" = "markup_layers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "markup_layers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "markup_layers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "markup_layers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "markup_layers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "sealed_released" ON "markup_layers" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "markup_layers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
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
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);--> statement-breakpoint
CREATE POLICY "sealed_own_org" ON "markup_layers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("markup_layers"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "review_comment_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("review_comment_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_comment_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("review_comment_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_comment_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "review_comment_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("review_comment_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("review_comment_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "review_comment_drafts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "review_comment_drafts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "review_comment_drafts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "review_comments" AS PERMISSIVE FOR ALL TO "pm_app" USING ("review_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("review_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "review_comments" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("review_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "review_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "review_comments"."tenant_id"
        and "record_party_grant"."project_id" = "review_comments"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "review_comments"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("review_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "review_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "review_comments"."tenant_id"
        and "record_party_grant"."project_id" = "review_comments"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "review_comments"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "review_comments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "review_comments" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "review_comments" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "sealed_released" ON "review_comments" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "review_comments"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else exists (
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
        ) else "submittal_revisions"."state" in ('approved', 'approved_with_comments', 'returned', 'rejected') end) then true else exists (
          select 1 from "submittal_review_steps" "later"
          where "later"."tenant_id" = "submittal_review_steps"."tenant_id"
            and "later"."submittal_revision_id" = "submittal_review_steps"."submittal_revision_id"
            and "later"."organisation_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
            and "later"."step_key" not in ('contractorCheck')
            and "later"."stage_index" > "submittal_review_steps"."stage_index"
        ) end
    ) end);--> statement-breakpoint
CREATE POLICY "sealed_own_org" ON "review_comments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("review_comments"."author_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "markup_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "markup_layers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('markup_layers'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
ALTER TABLE "markup_annotations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('markup_annotations'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
ALTER TABLE "review_comments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('review_comments'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- A step is sealed once, in the transaction that records its letter. A step decided before this
-- migration has its letter already, so nothing can ever be added to it.
CREATE FUNCTION "submittal_review_step_opens_sealing"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		NEW.sealed_at := NULL;
	ELSIF OLD.code_letter IS NULL AND NEW.code_letter IS NOT NULL THEN
		NEW.sealed_at := transaction_timestamp();
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Named to fire after `submittal_review_steps_evidence`, which refuses any other change.
CREATE TRIGGER "submittal_review_steps_opens_sealing" BEFORE INSERT OR UPDATE ON "submittal_review_steps"
	FOR EACH ROW EXECUTE FUNCTION "submittal_review_step_opens_sealing"();
--> statement-breakpoint
-- A sealed row is written only by the decision of its step, and only about a file of its revision.
CREATE FUNCTION "markup_is_sealed_by_its_decision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_file uuid;
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.submittal_review_steps s
		WHERE s.tenant_id = NEW.tenant_id AND s.workflow_step_id = NEW.workflow_step_id
			AND s.submittal_revision_id = NEW.submittal_revision_id
			AND s.organisation_id = NEW.author_org_id
			AND s.sealed_at = transaction_timestamp()
	) THEN
		RAISE EXCEPTION 'markup is sealed only by the decision of its step' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_TABLE_NAME = 'markup_layers' THEN
		v_file := NEW.attachment_id;
		NEW.sealed_at := transaction_timestamp();
	ELSIF TG_TABLE_NAME = 'review_comments' THEN
		v_file := NEW.anchor_attachment_id;
		NEW.sealed_at := transaction_timestamp();
	END IF;
	IF v_file IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.submittal_files f
		WHERE f.tenant_id = NEW.tenant_id AND f.attachment_id = v_file
			AND f.submittal_revision_id = NEW.submittal_revision_id
	) THEN
		RAISE EXCEPTION 'markup is on a file of its own revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "markup_is_never_changed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'sealed markup cannot be changed or removed' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "markup_layers_sealing" BEFORE INSERT ON "markup_layers"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_sealed_by_its_decision"();
--> statement-breakpoint
CREATE TRIGGER "markup_layers_sealed" BEFORE UPDATE OR DELETE ON "markup_layers"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "markup_layers_no_truncate" BEFORE TRUNCATE ON "markup_layers"
	FOR EACH STATEMENT EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "markup_layers" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "markup_annotations_sealing" BEFORE INSERT ON "markup_annotations"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_sealed_by_its_decision"();
--> statement-breakpoint
CREATE TRIGGER "markup_annotations_sealed" BEFORE UPDATE OR DELETE ON "markup_annotations"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "markup_annotations_no_truncate" BEFORE TRUNCATE ON "markup_annotations"
	FOR EACH STATEMENT EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "markup_annotations" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "review_comments_sealing" BEFORE INSERT ON "review_comments"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_sealed_by_its_decision"();
--> statement-breakpoint
CREATE TRIGGER "review_comments_sealed" BEFORE UPDATE OR DELETE ON "review_comments"
	FOR EACH ROW EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "review_comments_no_truncate" BEFORE TRUNCATE ON "review_comments"
	FOR EACH STATEMENT EXECUTE FUNCTION "markup_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "review_comments" TO "pm_app";
--> statement-breakpoint
-- A draft is written only while its step is not yet sealed, about a file of its revision. The share
-- lock makes a save and the decision queue: whichever is second sees what the first did.
CREATE FUNCTION "markup_draft_follows_its_step"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_file uuid;
BEGIN
	PERFORM 1 FROM public.submittal_review_steps s
	WHERE s.tenant_id = NEW.tenant_id AND s.workflow_step_id = NEW.workflow_step_id
		AND s.submittal_revision_id = NEW.submittal_revision_id AND s.sealed_at IS NULL
		AND s.code_letter IS NULL AND s.organisation_id = NEW.owner_org_id
	FOR SHARE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'the step of this draft has been decided' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_TABLE_NAME = 'markup_drafts' THEN
		v_file := NEW.attachment_id;
	ELSE
		v_file := NEW.anchor_attachment_id;
	END IF;
	IF v_file IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.submittal_files f
		WHERE f.tenant_id = NEW.tenant_id AND f.attachment_id = v_file
			AND f.submittal_revision_id = NEW.submittal_revision_id
	) THEN
		RAISE EXCEPTION 'markup is on a file of its own revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "markup_drafts_step" BEFORE INSERT OR UPDATE ON "markup_drafts"
	FOR EACH ROW EXECUTE FUNCTION "markup_draft_follows_its_step"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "markup_drafts" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "review_comment_drafts_step" BEFORE INSERT OR UPDATE ON "review_comment_drafts"
	FOR EACH ROW EXECUTE FUNCTION "markup_draft_follows_its_step"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "review_comment_drafts" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "markup_drafts_bump_row_version" BEFORE UPDATE ON "markup_drafts"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "review_comment_drafts_bump_row_version" BEFORE UPDATE ON "review_comment_drafts"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
-- The pages of a canonical copy, so that a mark beyond the last one is refused at save.
ALTER TABLE "grt_document_jobs" ADD COLUMN "page_count" integer;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_page_count_positive" CHECK ("page_count" > 0);--> statement-breakpoint
CREATE FUNCTION "grt_document_job_keeps_its_page_count"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.result_sha256 IS NOT NULL AND NEW.page_count IS DISTINCT FROM OLD.page_count THEN
		RAISE EXCEPTION 'grt_document_jobs: a job never changes its file or its result'
			USING ERRCODE = 'DJ002';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_jobs_page_count" BEFORE UPDATE ON "grt_document_jobs"
	FOR EACH ROW EXECUTE FUNCTION "grt_document_job_keeps_its_page_count"();
