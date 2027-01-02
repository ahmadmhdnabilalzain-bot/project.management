-- M23-2a (design specified-against-submitted 2.1, 2.4): the offer of a submittal revision, what the
-- decision recorded of it, and accepted equals. It follows M23-1a, whose tables it names.
-- Restore: drop the five tables, their two functions and the two unique constraints added to
-- `requirement_systems` and `requirement_revisions`.
CREATE TABLE "accepted_equals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"system_id" uuid NOT NULL,
	"maker" text NOT NULL,
	"model" text,
	"submittal_revision_id" uuid NOT NULL,
	"accepted_by" uuid NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accepted_equals_revision_uq" UNIQUE("tenant_id","submittal_revision_id")
);
--> statement-breakpoint
ALTER TABLE "accepted_equals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "submittal_comparison_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"comparison" jsonb NOT NULL,
	"reasons" jsonb NOT NULL,
	"accepted_equal" boolean NOT NULL,
	"rules_version" integer NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submittal_comparison_snapshots_step_uq" UNIQUE("tenant_id","step_id")
);
--> statement-breakpoint
ALTER TABLE "submittal_comparison_snapshots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "submittal_offer_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"expires_on" date,
	CONSTRAINT "submittal_offer_certificates_position_uq" UNIQUE("tenant_id","submittal_revision_id","position"),
	CONSTRAINT "submittal_offer_certificates_kind_valid" CHECK ("submittal_offer_certificates"."kind" in ('civil_defence', 'municipality_product', 'other'))
);
--> statement-breakpoint
ALTER TABLE "submittal_offer_certificates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "submittal_offer_values" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"clause" text NOT NULL,
	"number" numeric,
	"unit" text,
	"stated" text,
	"yes" boolean,
	"standards" text[],
	"page" integer,
	"claims_equivalence" boolean DEFAULT false NOT NULL,
	CONSTRAINT "submittal_offer_values_clause_uq" UNIQUE("tenant_id","submittal_revision_id","clause")
);
--> statement-breakpoint
ALTER TABLE "submittal_offer_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "submittal_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"submittal_revision_id" uuid NOT NULL,
	"system_id" uuid NOT NULL,
	"requirement_revision_id" uuid,
	"maker" text,
	"model" text,
	"origin" text,
	"supplier_name" text,
	CONSTRAINT "submittal_offers_revision_uq" UNIQUE("tenant_id","submittal_revision_id")
);
--> statement-breakpoint
ALTER TABLE "submittal_offers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_place_uq" UNIQUE("tenant_id","project_id","system_id","id");
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_place_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
ALTER TABLE "accepted_equals" ADD CONSTRAINT "accepted_equals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "accepted_equals" ADD CONSTRAINT "accepted_equals_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "accepted_equals" ADD CONSTRAINT "accepted_equals_system_fk" FOREIGN KEY ("tenant_id","project_id","system_id") REFERENCES "public"."requirement_systems"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "accepted_equals" ADD CONSTRAINT "accepted_equals_accepted_by_fk" FOREIGN KEY ("tenant_id","accepted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_comparison_snapshots" ADD CONSTRAINT "submittal_comparison_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_comparison_snapshots" ADD CONSTRAINT "submittal_comparison_snapshots_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_comparison_snapshots" ADD CONSTRAINT "submittal_comparison_snapshots_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offer_certificates" ADD CONSTRAINT "submittal_offer_certificates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offer_certificates" ADD CONSTRAINT "submittal_offer_certificates_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offer_values" ADD CONSTRAINT "submittal_offer_values_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offer_values" ADD CONSTRAINT "submittal_offer_values_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offers" ADD CONSTRAINT "submittal_offers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offers" ADD CONSTRAINT "submittal_offers_revision_fk" FOREIGN KEY ("tenant_id","project_id","submittal_revision_id") REFERENCES "public"."submittal_revisions"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offers" ADD CONSTRAINT "submittal_offers_system_fk" FOREIGN KEY ("tenant_id","project_id","system_id") REFERENCES "public"."requirement_systems"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "submittal_offers" ADD CONSTRAINT "submittal_offers_requirement_fk" FOREIGN KEY ("tenant_id","project_id","system_id","requirement_revision_id") REFERENCES "public"."requirement_revisions"("tenant_id","project_id","system_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "accepted_equals" AS PERMISSIVE FOR ALL TO "pm_app" USING ("accepted_equals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "accepted_equals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("accepted_equals"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "accepted_equals"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "accepted_equal_issuer_insert" ON "accepted_equals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("accepted_equals"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "accepted_equals" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "accepted_equals" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "accepted_equals" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_comparison_snapshots" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_comparison_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_comparison_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_comparison_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_comparison_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_comparison_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_comparison_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_comparison_snapshots"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_comparison_snapshots"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_comparison_snapshots"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_comparison_snapshots"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_comparison_snapshots"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_comparison_snapshots"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_comparison_snapshots"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_comparison_snapshots"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_offer_certificates" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_offer_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offer_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_offer_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offer_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_offer_certificates" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_offer_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offer_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offer_certificates"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offer_certificates"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offer_certificates"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_offer_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offer_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offer_certificates"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offer_certificates"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offer_certificates"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_offer_certificates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_offer_certificates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_offer_certificates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_offer_values" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_offer_values"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offer_values"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_offer_values"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offer_values"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_offer_values" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_offer_values"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offer_values"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offer_values"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offer_values"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offer_values"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_offer_values"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offer_values"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offer_values"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offer_values"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offer_values"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_offer_values" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_offer_values" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_offer_values" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "submittal_offers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("submittal_offers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("submittal_offers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "submittal_offers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "submittal_offers" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("submittal_offers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    )) WITH CHECK ("submittal_offers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    and "submittal_offers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid
    and exists (
      select 1 from "record_party_grant"
      where "record_party_grant"."tenant_id" = "submittal_offers"."tenant_id"
        and "record_party_grant"."project_id" = "submittal_offers"."project_id"
        and "record_party_grant"."record_type" = 'submittal_revision'
        and "record_party_grant"."record_id" = "submittal_offers"."submittal_revision_id"
        and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
    ));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "submittal_offers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "submittal_offers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "submittal_offers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_offers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_offers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_offers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offers"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offers"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offers"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_offer_values" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_values"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_values"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_values"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_offer_values" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_values"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_values"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_values"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_offer_values" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_values"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_values"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_values"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_offer_certificates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_certificates"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_certificates"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_certificates"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_offer_certificates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_certificates"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_certificates"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_certificates"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_offer_certificates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_offer_certificates"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_offer_certificates"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_offer_certificates"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_insert" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_comparison_snapshots"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_comparison_snapshots"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_comparison_snapshots"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_update" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_comparison_snapshots"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_comparison_snapshots"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_comparison_snapshots"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
CREATE POLICY "grt_copy_delete" ON "submittal_comparison_snapshots" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (not exists (
    select 1 from "record_party_grant"
    where "record_party_grant"."tenant_id" = "submittal_comparison_snapshots"."tenant_id"
      and "record_party_grant"."project_id" = "submittal_comparison_snapshots"."project_id"
      and "record_party_grant"."record_type" = 'submittal_revision'
      and "record_party_grant"."record_id" = "submittal_comparison_snapshots"."submittal_revision_id"
      and "record_party_grant"."org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid
      and "record_party_grant"."grant_role" = 'copy'
  ));
--> statement-breakpoint
ALTER TABLE "submittal_offers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_offer_values" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_offer_certificates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "submittal_comparison_snapshots" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "accepted_equals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_offers'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_offer_values'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_offer_certificates'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
SELECT public.grt_declare_child_table('submittal_comparison_snapshots'::regclass, 'submittal_revision', 'submittal_revision_id');
--> statement-breakpoint
-- The offer is evidence with its revision: written on a draft only. The share lock makes a submit
-- and a change of the offer queue.
CREATE FUNCTION "submittal_offer_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
	v_revision uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.submittal_revision_id ELSE NEW.submittal_revision_id END;
	v_state text;
BEGIN
	SELECT r.state INTO v_state FROM public.submittal_revisions r
	WHERE r.tenant_id = v_tenant AND r.id = v_revision FOR SHARE;
	IF v_state IS DISTINCT FROM 'draft' THEN
		RAISE EXCEPTION 'the offer of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF TG_OP = 'UPDATE' AND NEW.submittal_revision_id IS DISTINCT FROM OLD.submittal_revision_id THEN
		RAISE EXCEPTION 'an offer stays with its revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_offers_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "submittal_offers"
FOR EACH ROW EXECUTE FUNCTION "submittal_offer_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "submittal_offer_values_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "submittal_offer_values"
FOR EACH ROW EXECUTE FUNCTION "submittal_offer_follows_its_revision"();
--> statement-breakpoint
CREATE TRIGGER "submittal_offer_certificates_follow_revision" BEFORE INSERT OR UPDATE OR DELETE ON "submittal_offer_certificates"
FOR EACH ROW EXECUTE FUNCTION "submittal_offer_follows_its_revision"();
--> statement-breakpoint
-- What a decision recorded is never changed.
CREATE FUNCTION "comparison_record_is_never_changed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RAISE EXCEPTION 'what a decision recorded cannot change' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "submittal_comparison_snapshots_kept" BEFORE UPDATE OR DELETE ON "submittal_comparison_snapshots"
FOR EACH ROW EXECUTE FUNCTION "comparison_record_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "submittal_comparison_snapshots_no_truncate" BEFORE TRUNCATE ON "submittal_comparison_snapshots"
FOR EACH STATEMENT EXECUTE FUNCTION "comparison_record_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "accepted_equals_kept" BEFORE UPDATE OR DELETE ON "accepted_equals"
FOR EACH ROW EXECUTE FUNCTION "comparison_record_is_never_changed"();
--> statement-breakpoint
CREATE TRIGGER "accepted_equals_no_truncate" BEFORE TRUNCATE ON "accepted_equals"
FOR EACH STATEMENT EXECUTE FUNCTION "comparison_record_is_never_changed"();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_offers" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_offer_values" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "submittal_offer_certificates" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "submittal_comparison_snapshots" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "accepted_equals" TO "pm_app";
