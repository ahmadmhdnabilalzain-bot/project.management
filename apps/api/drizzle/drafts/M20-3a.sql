-- M20-3a: what a person does with a hint. Needs the tables of M20-2a.
ALTER TABLE "ai_hints" ADD COLUMN "status" text DEFAULT 'shown' NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_hints" ADD COLUMN "row_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_hints" ADD CONSTRAINT "ai_hints_status_valid" CHECK ("ai_hints"."status" in ('shown', 'addressed', 'adopted', 'dismissed'));
--> statement-breakpoint
CREATE TABLE "ai_hint_feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hint_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"reason_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_hint_feedback_once_uq" UNIQUE("tenant_id","hint_id","user_id"),
	CONSTRAINT "ai_hint_feedback_verdict_valid" CHECK ("ai_hint_feedback"."verdict" in ('useful', 'wrong', 'dismissed')),
	CONSTRAINT "ai_hint_feedback_reason_valid" CHECK ("ai_hint_feedback"."reason_code" in ('not_applicable', 'wrong_reading', 'wrong_clause', 'already_handled', 'unclear'))
);
--> statement-breakpoint
ALTER TABLE "ai_hint_feedback" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD COLUMN "source" text DEFAULT 'typed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD COLUMN "ai_hint_ref" uuid;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "source" text DEFAULT 'typed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "ai_hint_ref" uuid;
--> statement-breakpoint
ALTER TABLE "ai_hint_feedback" ADD CONSTRAINT "ai_hint_feedback_hint_fk" FOREIGN KEY ("tenant_id","project_id","hint_id") REFERENCES "public"."ai_hints"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_source_valid" CHECK ("review_comment_drafts"."source" in ('typed', 'ai_hint_copied'));
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_source_named" CHECK (("review_comment_drafts"."source" = 'typed') = ("review_comment_drafts"."ai_hint_ref" is null));
--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_source_valid" CHECK ("review_comments"."source" in ('typed', 'ai_hint_copied'));
--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_source_named" CHECK (("review_comments"."source" = 'typed') = ("review_comments"."ai_hint_ref" is null));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ai_hint_feedback" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ai_hint_feedback"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_feedback"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ai_hint_feedback"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ai_hint_feedback"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "ai_hint_feedback" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("ai_hint_feedback"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hint_feedback"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hint_feedback"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hint_feedback"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint'
        and "record_party_grant"."record_id" = "ai_hint_feedback"."hint_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("ai_hint_feedback"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "ai_hint_feedback"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "ai_hint_feedback"."tenant_id"
        and "record_party_grant"."project_id" = "ai_hint_feedback"."project_id"
        and "record_party_grant"."record_type" = 'ai_hint'
        and "record_party_grant"."record_id" = "ai_hint_feedback"."hint_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "ai_hint_feedback" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "ai_hint_feedback" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "ai_hint_feedback" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "ai_hint_feedback" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('ai_hint_feedback'::regclass, 'ai_hint', 'hint_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_hint_feedback" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("verdict", "reason_code", "created_at") ON "ai_hint_feedback" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "row_version") ON "ai_hints" TO "pm_app";
