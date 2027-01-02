-- The issues of the handover package by transmittal (M15-5a). Both tables are insert-only.
-- Rollback: drop handover_package_issue_items, handover_package_issues and the function
-- handover_keep_package_issue and attachments.sha256.
-- A shared file confirmed before this has no hash; it is sent once its item is resubmitted.
ALTER TABLE "attachments" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_sha256_format" CHECK ("attachments"."sha256" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
CREATE TABLE "handover_package_issues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"seq" integer NOT NULL,
	"transmittal_id" uuid NOT NULL,
	"item_count" integer NOT NULL,
	"manifest_sha256" text NOT NULL,
	"supersedes_issue_id" uuid,
	"issued_by" uuid NOT NULL,
	"issued_org_id" uuid NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	CONSTRAINT "handover_package_issue_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "handover_package_issue_company_uq" UNIQUE("tenant_id","project_id","id","issued_org_id"),
	CONSTRAINT "handover_package_issue_seq_uq" UNIQUE("tenant_id","project_id","seq"),
	CONSTRAINT "handover_package_issue_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "handover_package_issue_item_count" CHECK ("handover_package_issues"."item_count" >= 1),
	CONSTRAINT "handover_package_issue_manifest" CHECK ("handover_package_issues"."manifest_sha256" ~ '^[0-9a-f]{64}$')
);--> statement-breakpoint
CREATE TABLE "handover_package_issue_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"round_no" integer NOT NULL,
	"document_version_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	CONSTRAINT "handover_package_issue_item_sha256" CHECK ("handover_package_issue_items"."file_sha256" ~ '^[0-9a-f]{64}$')
);--> statement-breakpoint
ALTER TABLE "handover_package_issues" ADD CONSTRAINT "handover_package_issues_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issues" ADD CONSTRAINT "handover_package_issue_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issues" ADD CONSTRAINT "handover_package_issue_company_fk" FOREIGN KEY ("tenant_id","issued_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issues" ADD CONSTRAINT "handover_package_issue_supersedes_fk" FOREIGN KEY ("tenant_id","project_id","supersedes_issue_id","issued_org_id") REFERENCES "public"."handover_package_issues"("tenant_id","project_id","id","issued_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issue_items" ADD CONSTRAINT "handover_package_issue_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issue_items" ADD CONSTRAINT "handover_package_issue_item_issue_fk" FOREIGN KEY ("tenant_id","project_id","issue_id") REFERENCES "public"."handover_package_issues"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_package_issue_items" ADD CONSTRAINT "handover_package_issue_item_item_fk" FOREIGN KEY ("tenant_id","project_id","item_id") REFERENCES "public"."closeout_item"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "handover_package_issue_item_issue_idx" ON "handover_package_issue_items" USING btree ("tenant_id","project_id","issue_id");--> statement-breakpoint
ALTER TABLE "handover_package_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "handover_package_issues" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "handover_package_issues" AS PERMISSIVE FOR ALL TO "pm_app" USING ("handover_package_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_package_issues"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("handover_package_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_package_issues"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "handover_package_issues" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "handover_package_issues" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "handover_package_issues" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
GRANT SELECT, INSERT ON "handover_package_issues" TO "pm_app";--> statement-breakpoint
ALTER TABLE "handover_package_issue_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "handover_package_issue_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "handover_package_issue_items" AS PERMISSIVE FOR ALL TO "pm_app" USING ("handover_package_issue_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_package_issue_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("handover_package_issue_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "handover_package_issue_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "handover_package_issue_items" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "handover_package_issue_items" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "handover_package_issue_items" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
GRANT SELECT, INSERT ON "handover_package_issue_items" TO "pm_app";--> statement-breakpoint
CREATE FUNCTION "handover_keep_package_issue"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'a package issue is not changed' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "handover_package_issues_keep" BEFORE UPDATE OR DELETE ON "handover_package_issues"
FOR EACH ROW EXECUTE FUNCTION "handover_keep_package_issue"();--> statement-breakpoint
CREATE TRIGGER "handover_package_issue_items_keep" BEFORE UPDATE OR DELETE ON "handover_package_issue_items"
FOR EACH ROW EXECUTE FUNCTION "handover_keep_package_issue"();
