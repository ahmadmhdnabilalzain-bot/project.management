-- M02-12b: a company stamp placed by hand on a published drawing revision.
-- Forward only. Rollback: DROP TABLE drawing_stamps. Rows are evidence: they are added and never
-- changed, so the application is given no update and no delete.
CREATE TABLE "drawing_stamps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"stamp_id" uuid NOT NULL,
	"stamp_version_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"image" "bytea" NOT NULL,
	"image_sha256" text NOT NULL,
	"text_en" text NOT NULL,
	"text_ar" text NOT NULL,
	"source_sha256" text NOT NULL,
	"page_no" integer NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"width" real NOT NULL,
	"height" real NOT NULL,
	"applied_by" uuid NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_stamps_once_per_page" UNIQUE("tenant_id","revision_id","stamp_id","page_no"),
	CONSTRAINT "drawing_stamps_page" CHECK ("drawing_stamps"."page_no" between 1 and 2000),
	CONSTRAINT "drawing_stamps_on_the_sheet" CHECK ("drawing_stamps"."x" >= 0 and "drawing_stamps"."y" >= 0 and "drawing_stamps"."width" > 0 and "drawing_stamps"."height" > 0 and "drawing_stamps"."x" + "drawing_stamps"."width" <= 1.001 and "drawing_stamps"."y" + "drawing_stamps"."height" <= 1.001)
);
--> statement-breakpoint
ALTER TABLE "drawing_stamps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drawing_stamps" ADD CONSTRAINT "drawing_stamps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_stamps" ADD CONSTRAINT "drawing_stamps_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_stamps" ADD CONSTRAINT "drawing_stamps_stamp_fk" FOREIGN KEY ("tenant_id","org_id","stamp_id") REFERENCES "public"."org_stamp"("tenant_id","owner_org_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drawing_stamps_revision_idx" ON "drawing_stamps" USING btree ("tenant_id","revision_id");--> statement-breakpoint
CREATE POLICY "drawing_stamps_own_name" ON "drawing_stamps" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("drawing_stamps"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_stamps" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_stamps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_stamps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_stamps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_stamps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "drawing_stamps" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_stamps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_stamps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_stamps"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_stamps"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_stamps"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("drawing_stamps"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_stamps"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_stamps"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_stamps"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_stamps"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_stamps" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_stamps" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_stamps" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "drawing_stamps" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('drawing_stamps'::regclass, 'drawing_revision', 'revision_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "drawing_stamps" TO "pm_app";
