CREATE TABLE "boq_bill" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"contract_id" uuid,
	"title" text NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boq_bill_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "boq_bill_owner_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "boq_bill_title_length" CHECK (length("boq_bill"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "boq_bill" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "boq_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"section_id" uuid,
	"sort_no" integer NOT NULL,
	"item_no" text NOT NULL,
	"description_en" text DEFAULT '' NOT NULL,
	"description_ar" text DEFAULT '' NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"kind" text NOT NULL,
	"lineage_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "boq_item_no_uq" UNIQUE("tenant_id","revision_id","item_no"),
	CONSTRAINT "boq_item_sort_uq" UNIQUE("tenant_id","revision_id","sort_no"),
	CONSTRAINT "boq_item_scope_uq" UNIQUE("tenant_id","project_id","bill_id","id"),
	CONSTRAINT "boq_item_kind_valid" CHECK ("boq_item"."kind" in ('measured', 'lump_sum', 'provisional')),
	CONSTRAINT "boq_item_quantity_not_negative" CHECK ("boq_item"."quantity" >= 0),
	CONSTRAINT "boq_item_sum_is_one" CHECK ("boq_item"."kind" = 'measured' or "boq_item"."quantity" = 1),
	CONSTRAINT "boq_item_text_length" CHECK (length("boq_item"."item_no") between 1 and 40 and length("boq_item"."unit") between 1 and 20 and length("boq_item"."description_en") <= 2000 and length("boq_item"."description_ar") <= 2000),
	CONSTRAINT "boq_item_described" CHECK ("boq_item"."description_en" <> '' or "boq_item"."description_ar" <> '')
);
--> statement-breakpoint
ALTER TABLE "boq_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "boq_item_price" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"rate_minor" bigint,
	"lump_sum_minor" bigint,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boq_item_price_one_column" CHECK (num_nonnulls("boq_item_price"."rate_minor", "boq_item_price"."lump_sum_minor") = 1),
	CONSTRAINT "boq_item_price_range" CHECK (coalesce("boq_item_price"."rate_minor", "boq_item_price"."lump_sum_minor") between 0 and 9000000000000000),
	CONSTRAINT "boq_item_price_currency" CHECK ("boq_item_price"."currency" = 'AED')
);
--> statement-breakpoint
ALTER TABLE "boq_item_price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "boq_revision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "boq_revision_no_uq" UNIQUE("tenant_id","bill_id","revision_no"),
	CONSTRAINT "boq_revision_scope_uq" UNIQUE("tenant_id","project_id","bill_id","id"),
	CONSTRAINT "boq_revision_no_positive" CHECK ("boq_revision"."revision_no" >= 1),
	CONSTRAINT "boq_revision_status_valid" CHECK ("boq_revision"."status" in ('draft'))
);
--> statement-breakpoint
ALTER TABLE "boq_revision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "boq_section" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"parent_id" uuid,
	"sort_no" integer NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	CONSTRAINT "boq_section_sort_uq" UNIQUE("tenant_id","revision_id","sort_no"),
	CONSTRAINT "boq_section_scope_uq" UNIQUE("tenant_id","revision_id","id"),
	CONSTRAINT "boq_section_text_length" CHECK (length("boq_section"."code") <= 40 and length("boq_section"."title") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "boq_section" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "boq_bill" ADD CONSTRAINT "boq_bill_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_bill" ADD CONSTRAINT "boq_bill_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_bill" ADD CONSTRAINT "boq_bill_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item" ADD CONSTRAINT "boq_item_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item" ADD CONSTRAINT "boq_item_revision_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id") REFERENCES "public"."boq_revision"("tenant_id","project_id","bill_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item" ADD CONSTRAINT "boq_item_section_fk" FOREIGN KEY ("tenant_id","revision_id","section_id") REFERENCES "public"."boq_section"("tenant_id","revision_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item_price" ADD CONSTRAINT "boq_item_price_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item_price" ADD CONSTRAINT "boq_item_price_item_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","item_id") REFERENCES "public"."boq_item"("tenant_id","project_id","bill_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item_price" ADD CONSTRAINT "boq_item_price_owner_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","owner_org_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_revision" ADD CONSTRAINT "boq_revision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_revision" ADD CONSTRAINT "boq_revision_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_section" ADD CONSTRAINT "boq_section_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_section" ADD CONSTRAINT "boq_section_revision_fk" FOREIGN KEY ("tenant_id","project_id","bill_id","revision_id") REFERENCES "public"."boq_revision"("tenant_id","project_id","bill_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_section" ADD CONSTRAINT "boq_section_parent_fk" FOREIGN KEY ("tenant_id","revision_id","parent_id") REFERENCES "public"."boq_section"("tenant_id","revision_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boq_bill_list_idx" ON "boq_bill" USING btree ("tenant_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "boq_item_price_bill_idx" ON "boq_item_price" USING btree ("tenant_id","project_id","bill_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_bill" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_bill"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_bill"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_bill"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_bill"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "boq_bill" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("boq_bill"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_bill"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_bill"."tenant_id"
        and "record_party_grant"."project_id" = "boq_bill"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_bill"."id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("boq_bill"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_bill"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_definer_scope" ON "boq_bill" AS PERMISSIVE FOR SELECT TO "pm_grant_definer" USING ("boq_bill"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_bill"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "boq_bill" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "boq_bill" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "boq_bill" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "boq_item" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("boq_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_item"."tenant_id"
        and "record_party_grant"."project_id" = "boq_item"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_item"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("boq_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_item"."tenant_id"
        and "record_party_grant"."project_id" = "boq_item"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_item"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "boq_item" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "boq_item" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "boq_item" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_item_price" AS PERMISSIVE FOR ALL TO "pm_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and project_id = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "boq_item_price" AS RESTRICTIVE FOR ALL TO "pm_app" USING (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK (owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_revision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "boq_revision" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("boq_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_revision"."tenant_id"
        and "record_party_grant"."project_id" = "boq_revision"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_revision"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("boq_revision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_revision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_revision"."tenant_id"
        and "record_party_grant"."project_id" = "boq_revision"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_revision"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "boq_revision" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "boq_revision" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "boq_revision" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "boq_section" AS PERMISSIVE FOR ALL TO "pm_app" USING ("boq_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("boq_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "boq_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "boq_section" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("boq_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_section"."tenant_id"
        and "record_party_grant"."project_id" = "boq_section"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_section"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("boq_section"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "boq_section"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "boq_section"."tenant_id"
        and "record_party_grant"."project_id" = "boq_section"."project_id"
        and "record_party_grant"."record_type" = 'boq_bill'
        and "record_party_grant"."record_id" = "boq_section"."bill_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "boq_section" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "boq_section" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "boq_section" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));--> statement-breakpoint
ALTER TABLE "boq_bill" ADD CONSTRAINT "boq_bill_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_section" ADD CONSTRAINT "boq_section_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_item" ADD CONSTRAINT "boq_item_bill_fk" FOREIGN KEY ("tenant_id","project_id","bill_id") REFERENCES "public"."boq_bill"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Rollback: drop boq_item_price, boq_item, boq_section, boq_revision and boq_bill, in that order.
-- Nothing else refers to them.
CREATE TRIGGER "boq_bill_bump_row_version" BEFORE UPDATE ON "boq_bill"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "boq_revision_bump_row_version" BEFORE UPDATE ON "boq_revision"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "boq_item_bump_row_version" BEFORE UPDATE ON "boq_item"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE TRIGGER "boq_item_price_bump_row_version" BEFORE UPDATE ON "boq_item_price"
FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
ALTER TABLE "boq_bill" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_table('boq_bill'::regclass, 'boq_bill');--> statement-breakpoint
ALTER TABLE "boq_revision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('boq_revision'::regclass, 'boq_bill', 'bill_id');--> statement-breakpoint
ALTER TABLE "boq_section" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('boq_section'::regclass, 'boq_bill', 'bill_id');--> statement-breakpoint
ALTER TABLE "boq_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT public.grt_declare_child_table('boq_item'::regclass, 'boq_bill', 'bill_id');--> statement-breakpoint
ALTER TABLE "boq_item_price" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A bill and its revision are never removed. Sections and items of a draft are; a removed item
-- takes its price with it by the foreign key.
GRANT SELECT, INSERT ON "boq_bill", "boq_revision" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "boq_section" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "boq_item", "boq_item_price" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("title", "contract_id") ON "boq_bill" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("section_id", "item_no", "description_en", "description_ar", "unit", "quantity", "kind") ON "boq_item" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "rate_minor", "lump_sum_minor", "updated_by", "updated_at") ON "boq_item_price" TO "pm_app";
