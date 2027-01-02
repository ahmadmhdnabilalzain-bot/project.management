-- M02-7a (design 02 §2.13.3): which consultant reviews a discipline, when it is not the lead
-- consultant.
-- Also the frozen baseline sets of drawing revisions (section 2.13.1).
-- Restore: drop `review_routing_rules`, `baseline_set_items`, `baseline_sets` and their two
-- guard functions, and the deviation columns of `review_comment_drafts` and `review_comments`.
CREATE TABLE "review_routing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"discipline_code" text NOT NULL,
	"consultant_participant_id" uuid NOT NULL,
	"active" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "review_routing_rules_discipline_uq" UNIQUE("tenant_id","project_id","discipline_code")
);
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_participant_fk" FOREIGN KEY ("tenant_id","project_id","consultant_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "review_routing_rules" ADD CONSTRAINT "review_routing_rules_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "review_routing_rules" AS PERMISSIVE FOR ALL TO "pm_app" USING ("review_routing_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_routing_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("review_routing_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "review_routing_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "review_routing_rules" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "review_routing_rules" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "review_routing_rules" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "review_routing_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "review_routing_rules" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "baseline_set_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"set_id" uuid NOT NULL,
	"drawing_revision_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"revision_code" text NOT NULL,
	"sheet_ref" text,
	"file_sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "baseline_set_items_revision_uq" UNIQUE("tenant_id","set_id","drawing_revision_id")
);
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "baseline_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"discipline_code" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"frozen_at" timestamp with time zone,
	"frozen_by" uuid,
	"supersedes_set_id" uuid,
	"superseded_at" timestamp with time zone,
	"authority_key" text,
	"approval_reference" text,
	"stamp_date" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "baseline_sets_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "baseline_sets_name_uq" UNIQUE("tenant_id","project_id","kind","discipline_code","name"),
	CONSTRAINT "baseline_sets_kind_valid" CHECK ("baseline_sets"."kind" in ('tender', 'authority_approved', 'issued_for_construction')),
	CONSTRAINT "baseline_sets_status_valid" CHECK ("baseline_sets"."status" in ('draft', 'frozen')),
	CONSTRAINT "baseline_sets_frozen_dated" CHECK (("baseline_sets"."status" = 'frozen') = ("baseline_sets"."frozen_at" is not null)),
	CONSTRAINT "baseline_sets_approval_named" CHECK ("baseline_sets"."kind" <> 'authority_approved' or ("baseline_sets"."authority_key" is not null and "baseline_sets"."approval_reference" is not null and "baseline_sets"."stamp_date" is not null))
);
--> statement-breakpoint
ALTER TABLE "baseline_sets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_set_fk" FOREIGN KEY ("tenant_id","project_id","set_id") REFERENCES "public"."baseline_sets"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_revision_fk" FOREIGN KEY ("tenant_id","project_id","drawing_id","drawing_revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","drawing_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_sets" ADD CONSTRAINT "baseline_sets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_sets" ADD CONSTRAINT "baseline_sets_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_sets" ADD CONSTRAINT "baseline_sets_supersedes_fk" FOREIGN KEY ("tenant_id","project_id","supersedes_set_id") REFERENCES "public"."baseline_sets"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_sets" ADD CONSTRAINT "baseline_sets_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "baseline_sets" ADD CONSTRAINT "baseline_sets_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "baseline_sets_one_in_force_uq" ON "baseline_sets" USING btree ("tenant_id","project_id","kind","discipline_code") WHERE "baseline_sets"."status" = 'frozen' and "baseline_sets"."superseded_at" is null and "baseline_sets"."kind" <> 'authority_approved';
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_set_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_set_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_set_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_set_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_set_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "baseline_set_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "baseline_set_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "baseline_set_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "baseline_sets" AS PERMISSIVE FOR ALL TO "pm_app" USING ("baseline_sets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_sets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("baseline_sets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "baseline_sets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "baseline_sets" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "baseline_sets" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "baseline_sets" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "baseline_sets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A frozen set is evidence of what a submission was reviewed against: only the mark that a newer
-- set replaced it is ever written.
CREATE FUNCTION "public"."baseline_sets_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
	IF OLD.status = 'frozen' AND (
		TG_OP = 'DELETE'
		OR OLD.superseded_at IS NOT NULL
		OR to_jsonb(NEW) - ARRAY['superseded_at', 'row_version', 'updated_by']
			IS DISTINCT FROM to_jsonb(OLD) - ARRAY['superseded_at', 'row_version', 'updated_by']
	) THEN
		RAISE EXCEPTION 'a frozen baseline set never changes' USING ERRCODE = 'BL001';
	END IF;
	RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "baseline_sets_frozen" BEFORE UPDATE OR DELETE ON "baseline_sets"
	FOR EACH ROW EXECUTE FUNCTION "public"."baseline_sets_guard"();
--> statement-breakpoint
CREATE FUNCTION "public"."baseline_set_items_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
	changed record;
	state text;
BEGIN
	IF TG_OP = 'DELETE' THEN changed := OLD; ELSE changed := NEW; END IF;
	-- Holds the set still: a freeze in another transaction waits for this change, or wins first.
	SELECT status INTO state FROM public.baseline_sets
		WHERE tenant_id = changed.tenant_id AND id = changed.set_id FOR SHARE;
	IF TG_OP = 'UPDATE' OR state IS DISTINCT FROM 'draft' THEN
		RAISE EXCEPTION 'the items of a frozen baseline set never change' USING ERRCODE = 'BL001';
	END IF;
	RETURN changed;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "baseline_set_items_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "baseline_set_items"
	FOR EACH ROW EXECUTE FUNCTION "public"."baseline_set_items_guard"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "baseline_sets" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "baseline_set_items" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD COLUMN "is_deviation" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD COLUMN "deviation_severity" text;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD COLUMN "spec_section_ref" text;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "is_deviation" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "deviation_severity" text;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "spec_section_ref" text;
--> statement-breakpoint
ALTER TABLE "review_comments" ADD COLUMN "deviation_ref" text;
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_deviation_whole" CHECK ("review_comment_drafts"."is_deviation" = ("review_comment_drafts"."deviation_severity" is not null) and ("review_comment_drafts"."is_deviation" or "review_comment_drafts"."spec_section_ref" is null));
--> statement-breakpoint
ALTER TABLE "review_comment_drafts" ADD CONSTRAINT "review_comment_drafts_deviation_severity_valid" CHECK ("review_comment_drafts"."deviation_severity" in ('minor', 'major', 'critical'));
--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_deviation_whole" CHECK ("review_comments"."is_deviation" = ("review_comments"."deviation_severity" is not null) and ("review_comments"."is_deviation" or "review_comments"."spec_section_ref" is null));
--> statement-breakpoint
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_deviation_severity_valid" CHECK ("review_comments"."deviation_severity" in ('minor', 'major', 'critical'));
