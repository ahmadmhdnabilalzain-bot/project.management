-- Pins on drawings (U-05), design docs/design/drawing-pins.md.
-- Forward only. Rollback: DROP TABLE drawing_revision_sheets, drawing_pin_placements, drawing_pins; ALTER TABLE
-- drawing_revisions DROP CONSTRAINT drawing_revisions_tenant_project_id_uq.
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
CREATE TABLE "drawing_pin_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"pin_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"page_no" integer NOT NULL,
	"x" numeric(7, 6) NOT NULL,
	"y" numeric(7, 6) NOT NULL,
	"status" text NOT NULL,
	"placed_by" uuid NOT NULL,
	"placed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "drawing_pin_placements_uq" UNIQUE("tenant_id","pin_id","revision_id"),
	CONSTRAINT "drawing_pin_placements_page" CHECK ("drawing_pin_placements"."page_no" between 1 and 2000),
	CONSTRAINT "drawing_pin_placements_on_the_sheet" CHECK ("drawing_pin_placements"."x" between 0 and 1 and "drawing_pin_placements"."y" between 0 and 1),
	CONSTRAINT "drawing_pin_placements_status" CHECK ("drawing_pin_placements"."status" in ('placed', 'carried', 'needs_review'))
);
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "drawing_pins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"drawing_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "drawing_pins_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "drawing_pins_subject_type_format" CHECK ("drawing_pins"."subject_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "drawing_pins_removed_pair" CHECK (("drawing_pins"."removed_at" is null) = ("drawing_pins"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "drawing_pins" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" ADD CONSTRAINT "drawing_pin_placements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" ADD CONSTRAINT "drawing_pin_placements_pin_fk" FOREIGN KEY ("tenant_id","project_id","pin_id") REFERENCES "public"."drawing_pins"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" ADD CONSTRAINT "drawing_pin_placements_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" ADD CONSTRAINT "drawing_pin_placements_placed_by_fk" FOREIGN KEY ("tenant_id","placed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pins" ADD CONSTRAINT "drawing_pins_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pins" ADD CONSTRAINT "drawing_pins_drawing_fk" FOREIGN KEY ("tenant_id","project_id","drawing_id") REFERENCES "public"."drawings"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_pins" ADD CONSTRAINT "drawing_pins_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "drawing_pin_placements_revision_idx" ON "drawing_pin_placements" USING btree ("tenant_id","revision_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_pins_live_uq" ON "drawing_pins" USING btree ("tenant_id","drawing_id","subject_type","subject_id") WHERE "drawing_pins"."removed_at" is null;
--> statement-breakpoint
CREATE INDEX "drawing_pins_subject_idx" ON "drawing_pins" USING btree ("tenant_id","project_id","subject_type","subject_id");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_pin_placements" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_pin_placements"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_pin_placements"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_pin_placements"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_pin_placements"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "drawing_pin_placements" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_pin_placements"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_pin_placements"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_pin_placements"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_pin_placements"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_pin_placements"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("drawing_pin_placements"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_pin_placements"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_pin_placements"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_pin_placements"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_pin_placements"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_pin_placements" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_pin_placements" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_pin_placements" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_pins" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_pins"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_pins"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_pins"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_pins"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "pin_of_a_held_drawing" ON "drawing_pins" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from "drawing_revisions" where "drawing_revisions"."tenant_id" = "drawing_pins"."tenant_id" and "drawing_revisions"."drawing_id" = "drawing_pins"."drawing_id"));
--> statement-breakpoint
CREATE POLICY "pin_owner_insert" ON "drawing_pins" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("drawing_pins"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_pins" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_pins" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_pins" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "drawing_pins" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_pin_placements" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A placement is a part of its revision: no row without a grant on it, and it never moves to another.
SELECT public.grt_declare_child_table('drawing_pin_placements'::regclass, 'drawing_revision', 'revision_id');
--> statement-breakpoint
GRANT SELECT, INSERT ON "drawing_pins", "drawing_pin_placements" TO "pm_app";
--> statement-breakpoint
-- A pin never changes what it pins or whose it is.
GRANT UPDATE ("removed_at", "removed_by", "row_version") ON "drawing_pins" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("page_no", "x", "y", "status", "placed_by", "placed_at") ON "drawing_pin_placements" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "drawing_revision_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"file_sha256" text NOT NULL,
	"page_no" integer NOT NULL,
	"width" numeric(10, 2) NOT NULL,
	"height" numeric(10, 2) NOT NULL,
	CONSTRAINT "drawing_revision_sheets_uq" UNIQUE("tenant_id","revision_id","file_sha256","page_no"),
	CONSTRAINT "drawing_revision_sheets_page" CHECK ("drawing_revision_sheets"."page_no" between 1 and 2000),
	CONSTRAINT "drawing_revision_sheets_size" CHECK ("drawing_revision_sheets"."width" > 0 and "drawing_revision_sheets"."height" > 0)
);
--> statement-breakpoint
ALTER TABLE "drawing_revision_sheets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "drawing_revision_sheets" ADD CONSTRAINT "drawing_revision_sheets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drawing_revision_sheets" ADD CONSTRAINT "drawing_revision_sheets_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "drawing_revision_sheets" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_revision_sheets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revision_sheets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("drawing_revision_sheets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "drawing_revision_sheets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "drawing_revision_sheets" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("drawing_revision_sheets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_revision_sheets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_revision_sheets"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_revision_sheets"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_revision_sheets"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("drawing_revision_sheets"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "drawing_revision_sheets"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "drawing_revision_sheets"."tenant_id"
        and "record_party_grant"."project_id" = "drawing_revision_sheets"."project_id"
        and "record_party_grant"."record_type" = 'drawing_revision'
        and "record_party_grant"."record_id" = "drawing_revision_sheets"."revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "drawing_revision_sheets" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "drawing_revision_sheets" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "drawing_revision_sheets" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "drawing_revision_sheets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A page size is a part of its revision: no row without a grant on it, and it never moves.
SELECT public.grt_declare_child_table('drawing_revision_sheets'::regclass, 'drawing_revision', 'revision_id');
--> statement-breakpoint
-- What was measured is never rewritten: another file has another hash.
GRANT SELECT, INSERT ON "drawing_revision_sheets" TO "pm_app";
