-- The comment cycle of issued minutes (design 03 §3.6): the closing time of the window, and the
-- comments, each read by its own company and the chair company.
-- Rollback: DROP TABLE "meeting_minute_comments", then drop the column. Comments are lost; the
-- audit log keeps that they were made and answered.
CREATE TABLE "meeting_minute_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"minutes_id" uuid NOT NULL,
	"chair_org_id" uuid NOT NULL,
	"item_key" uuid,
	"body" text NOT NULL,
	"lang" text NOT NULL,
	"by_user_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution_note" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "meeting_minute_comments_lang_valid" CHECK ("meeting_minute_comments"."lang" in ('en', 'ar')),
	CONSTRAINT "meeting_minute_comments_status_valid" CHECK ("meeting_minute_comments"."status" in ('open', 'accepted', 'rejected')),
	CONSTRAINT "meeting_minute_comments_answer_whole" CHECK (("meeting_minute_comments"."status" = 'open') = ("meeting_minute_comments"."resolved_at" is null and "meeting_minute_comments"."resolved_by" is null)),
	CONSTRAINT "meeting_minute_comments_rejection_reason" CHECK ("meeting_minute_comments"."status" <> 'rejected' or "meeting_minute_comments"."resolution_note" is not null),
	CONSTRAINT "meeting_minute_comments_text_length" CHECK (length("meeting_minute_comments"."body") <= 500 and length("meeting_minute_comments"."resolution_note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "meeting_minute_comments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD COLUMN "comment_window_closes_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "meeting_minute_comments" ADD CONSTRAINT "meeting_minute_comments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_comments" ADD CONSTRAINT "meeting_minute_comments_minutes_fk" FOREIGN KEY ("tenant_id","project_id","minutes_id","chair_org_id") REFERENCES "public"."meeting_minutes"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "meeting_minute_comments" ADD CONSTRAINT "meeting_minute_comments_item_fk" FOREIGN KEY ("tenant_id","minutes_id","item_key") REFERENCES "public"."meeting_minute_items"("tenant_id","minutes_id","item_key") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "meeting_minute_comments_minutes_idx" ON "meeting_minute_comments" USING btree ("tenant_id","minutes_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "meeting_minute_comments" AS PERMISSIVE FOR ALL TO "pm_app" USING ("meeting_minute_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("meeting_minute_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "meeting_minute_comments" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("meeting_minute_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "meeting_minute_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "meeting_minute_comments"."tenant_id"
        and "record_party_grant"."project_id" = "meeting_minute_comments"."project_id"
        and "record_party_grant"."record_type" = 'minutes_comment'
        and "record_party_grant"."record_id" = "meeting_minute_comments"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("meeting_minute_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "meeting_minute_comments" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("meeting_minute_comments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "meeting_minute_comments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "meeting_minute_comments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "meeting_minute_comments" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "meeting_minute_comments" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "meeting_minute_comments_writer_inserter" ON "meeting_minute_comments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("meeting_minute_comments"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from "meeting_minutes" where "meeting_minutes"."id" = "meeting_minute_comments"."minutes_id" and "meeting_minutes"."status" = 'issued_for_comment'));
--> statement-breakpoint
CREATE POLICY "meeting_minute_comments_chair_updater" ON "meeting_minute_comments" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("meeting_minute_comments"."chair_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "meeting_minute_comments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_table('meeting_minute_comments'::regclass, 'minutes_comment');
--> statement-breakpoint
GRANT SELECT, INSERT ON "meeting_minute_comments" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "resolution_note", "resolved_by", "resolved_at") ON "meeting_minute_comments" TO "pm_app";
