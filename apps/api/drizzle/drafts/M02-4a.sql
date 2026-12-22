-- M02-4a, submittals and their revisions (design 02 §2.4.1), class GRT.
-- Each table is its own record type, so a draft revision is granted to its owner alone.
-- No DELETE grant: a numbered record is withdrawn, and a draft leaves by `deleted_at`.
-- Restore: before the first row, drop both tables and `submittal_ref_is_write_once()`. After a
-- submittal exists, restore the pre-migration backup, because its number is already issued.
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
	"status" text DEFAULT 'draft' NOT NULL,
	"title_en" text,
	"title_ar" text,
	"spec_section" text,
	"country_of_origin" text,
	"drawing_ref" text,
	"workflow_instance_id" uuid,
	"workflow_cycle" integer,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "submittal_revisions_number_uq" UNIQUE("tenant_id","submittal_id","revision_no"),
	CONSTRAINT "submittal_revisions_workflow_uq" UNIQUE("tenant_id","workflow_instance_id","workflow_cycle"),
	CONSTRAINT "submittal_revisions_row_version_positive" CHECK ("submittal_revisions"."row_version" >= 1),
	CONSTRAINT "submittal_revisions_number_positive" CHECK ("submittal_revisions"."revision_no" >= 1),
	CONSTRAINT "submittal_revisions_status_valid" CHECK ("submittal_revisions"."status" in ('draft', 'submitted', 'closed', 'discarded')),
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
	"state" text DEFAULT 'draft' NOT NULL,
	"discipline_code" text,
	"wbs_node_id" uuid,
	"location_node_id" uuid,
	"subcontractor_org_id" uuid,
	"handler_user_id" uuid NOT NULL,
	"current_revision_no" integer DEFAULT 1 NOT NULL,
	"workflow_instance_id" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "submittals_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "submittals_row_version_positive" CHECK ("submittals"."row_version" >= 1),
	CONSTRAINT "submittals_kind_valid" CHECK ("submittals"."kind" in ('mas', 'shop_drawing')),
	CONSTRAINT "submittals_state_valid" CHECK ("submittals"."state" in ('draft', 'submitted', 'in_review', 'returned', 'rejected', 'approved', 'approved_with_comments', 'withdrawn')),
	CONSTRAINT "submittals_revision_positive" CHECK ("submittals"."current_revision_no" >= 1),
	CONSTRAINT "submittals_discipline_code_valid" CHECK ("submittals"."discipline_code" ~ '^[A-Z0-9]{1,10}$'),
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
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_subcontractor_fk" FOREIGN KEY ("tenant_id","subcontractor_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_handler_fk" FOREIGN KEY ("tenant_id","handler_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
CREATE TRIGGER "submittals_bump_row_version" BEFORE UPDATE ON "submittals"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "submittal_revisions_bump_row_version" BEFORE UPDATE ON "submittal_revisions"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
-- A number is issued once: never changed and never taken back, whoever writes.
CREATE FUNCTION "submittal_ref_is_write_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.ref IS NOT NULL AND NEW.ref IS DISTINCT FROM OLD.ref THEN
		RAISE EXCEPTION 'the number of a submittal cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "submittals_ref_write_once" BEFORE UPDATE OF "ref" ON "submittals"
FOR EACH ROW EXECUTE FUNCTION "submittal_ref_is_write_once"();--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "submittals", "submittal_revisions" TO "pm_app";
