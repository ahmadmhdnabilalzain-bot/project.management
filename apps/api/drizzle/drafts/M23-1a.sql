-- M23-1a (docs/design/specified-against-submitted.md section 2): what a system must meet and
-- which makers are accepted. A consultant's draft is private; an issued revision never changes.
-- Restore: drop the six `requirement_` tables and `requirement_lines_guard`.
CREATE TABLE "requirement_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"label_en" text NOT NULL,
	"label_ar" text NOT NULL,
	CONSTRAINT "requirement_certificates_position_uq" UNIQUE("tenant_id","revision_id","position"),
	CONSTRAINT "requirement_certificates_kind_valid" CHECK ("requirement_certificates"."kind" in ('civil_defence', 'municipality_product', 'other'))
);
--> statement-breakpoint
ALTER TABLE "requirement_certificates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "requirement_clauses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"clause" text NOT NULL,
	"text_en" text NOT NULL,
	"text_ar" text NOT NULL,
	"mandatory" boolean NOT NULL,
	"kind" text NOT NULL,
	"value" numeric,
	"min" numeric,
	"max" numeric,
	"unit" text,
	"options" text[],
	"standards" text[],
	"match" text,
	"expected" boolean,
	CONSTRAINT "requirement_clauses_number_uq" UNIQUE("tenant_id","revision_id","clause"),
	CONSTRAINT "requirement_clauses_position_uq" UNIQUE("tenant_id","revision_id","position"),
	CONSTRAINT "requirement_clauses_kind_valid" CHECK ("requirement_clauses"."kind" in ('at_least', 'at_most', 'equal', 'between', 'one_of', 'yes_no', 'standard', 'judged')),
	CONSTRAINT "requirement_clauses_kind_whole" CHECK ((case when "requirement_clauses"."value" is not null then 'v' else '' end) || (case when "requirement_clauses"."min" is not null then 'n' else '' end) || (case when "requirement_clauses"."max" is not null then 'x' else '' end) || (case when "requirement_clauses"."unit" is not null then 'u' else '' end) || (case when "requirement_clauses"."options" is not null then 'o' else '' end) || (case when "requirement_clauses"."standards" is not null then 's' else '' end) || (case when "requirement_clauses"."match" is not null then 'm' else '' end) || (case when "requirement_clauses"."expected" is not null then 'e' else '' end) = case "requirement_clauses"."kind" when 'between' then 'nxu' when 'one_of' then 'o' when 'yes_no' then 'e' when 'standard' then 'sm' when 'judged' then '' else 'vu' end),
	CONSTRAINT "requirement_clauses_range_ordered" CHECK ("requirement_clauses"."min" <= "requirement_clauses"."max")
);
--> statement-breakpoint
ALTER TABLE "requirement_clauses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "requirement_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"system_code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"discipline_code" text NOT NULL,
	"spec_section_id" uuid NOT NULL,
	"body" jsonb NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	CONSTRAINT "requirement_drafts_code_uq" UNIQUE("tenant_id","project_id","owner_org_id","system_code")
);
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "requirement_makers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"maker_name" text NOT NULL,
	"maker_key" text NOT NULL,
	"origin" text,
	"note" text,
	CONSTRAINT "requirement_makers_key_uq" UNIQUE("tenant_id","revision_id","maker_key"),
	CONSTRAINT "requirement_makers_position_uq" UNIQUE("tenant_id","revision_id","position")
);
--> statement-breakpoint
ALTER TABLE "requirement_makers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "requirement_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"system_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"discipline_code" text NOT NULL,
	"spec_section_id" uuid NOT NULL,
	"or_equal" boolean NOT NULL,
	"basis" text NOT NULL,
	"basis_record_id" uuid,
	"reason" text,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"content_sha256" text NOT NULL,
	"draft_version" integer NOT NULL,
	CONSTRAINT "requirement_revisions_no_uq" UNIQUE("tenant_id","system_id","revision_no"),
	CONSTRAINT "requirement_revisions_scope_uq" UNIQUE("tenant_id","project_id","id","owner_org_id"),
	CONSTRAINT "requirement_revisions_basis_valid" CHECK ("requirement_revisions"."basis" in ('initial', 'addendum', 'variation', 'accepted_equal', 'correction')),
	CONSTRAINT "requirement_revisions_change_explained" CHECK (("requirement_revisions"."revision_no" = 1) = ("requirement_revisions"."basis" = 'initial') and ("requirement_revisions"."basis" <> 'correction' or "requirement_revisions"."reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "requirement_systems" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"system_code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"discipline_code" text NOT NULL,
	"spec_section_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "requirement_systems_code_uq" UNIQUE("tenant_id","project_id","system_code"),
	CONSTRAINT "requirement_systems_scope_uq" UNIQUE("tenant_id","project_id","id","owner_org_id")
);
--> statement-breakpoint
ALTER TABLE "requirement_systems" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_certificates" ADD CONSTRAINT "requirement_certificates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_certificates" ADD CONSTRAINT "requirement_certificates_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id","owner_org_id") REFERENCES "public"."requirement_revisions"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_certificates" ADD CONSTRAINT "requirement_certificates_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_certificates" ADD CONSTRAINT "requirement_certificates_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_clauses" ADD CONSTRAINT "requirement_clauses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_clauses" ADD CONSTRAINT "requirement_clauses_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id","owner_org_id") REFERENCES "public"."requirement_revisions"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_clauses" ADD CONSTRAINT "requirement_clauses_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_clauses" ADD CONSTRAINT "requirement_clauses_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ADD CONSTRAINT "requirement_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ADD CONSTRAINT "requirement_drafts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ADD CONSTRAINT "requirement_drafts_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ADD CONSTRAINT "requirement_drafts_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_drafts" ADD CONSTRAINT "requirement_drafts_section_fk" FOREIGN KEY ("tenant_id","project_id","spec_section_id") REFERENCES "public"."spec_sections"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_makers" ADD CONSTRAINT "requirement_makers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_makers" ADD CONSTRAINT "requirement_makers_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id","owner_org_id") REFERENCES "public"."requirement_revisions"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_makers" ADD CONSTRAINT "requirement_makers_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_makers" ADD CONSTRAINT "requirement_makers_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_system_fk" FOREIGN KEY ("tenant_id","project_id","system_id","owner_org_id") REFERENCES "public"."requirement_systems"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_issued_by_fk" FOREIGN KEY ("tenant_id","issued_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" ADD CONSTRAINT "requirement_revisions_section_fk" FOREIGN KEY ("tenant_id","project_id","spec_section_id") REFERENCES "public"."spec_sections"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_owner_org_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "requirement_systems" ADD CONSTRAINT "requirement_systems_section_fk" FOREIGN KEY ("tenant_id","project_id","spec_section_id") REFERENCES "public"."spec_sections"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_certificates" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_certificates"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_certificates"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "requirement_issuer_insert" ON "requirement_certificates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("requirement_certificates"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_certificates" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_certificates" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_certificates" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_clauses" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_clauses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_clauses"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_clauses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_clauses"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "requirement_issuer_insert" ON "requirement_clauses" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("requirement_clauses"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_clauses" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_clauses" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_clauses" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_drafts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_drafts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_drafts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "requirement_drafts" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("requirement_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("requirement_drafts"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_drafts" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_drafts" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_drafts" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_makers" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_makers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_makers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_makers"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_makers"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "requirement_issuer_insert" ON "requirement_makers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("requirement_makers"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_makers" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_makers" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_makers" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_revisions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_revisions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_revisions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "requirement_issuer_insert" ON "requirement_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("requirement_revisions"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_revisions" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_revisions" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_revisions" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "requirement_systems" AS PERMISSIVE FOR ALL TO "pm_app" USING ("requirement_systems"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_systems"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("requirement_systems"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "requirement_systems"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "requirement_issuer_insert" ON "requirement_systems" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("requirement_systems"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.party_type in ('lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and p.status <> 'removed' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "grt_writer_insert" ON "requirement_systems" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_update" ON "requirement_systems" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (true) WITH CHECK ((select public.grt_caller_may_write()));
--> statement-breakpoint
CREATE POLICY "grt_writer_delete" ON "requirement_systems" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select public.grt_caller_may_write()));
--> statement-breakpoint
ALTER TABLE "requirement_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_systems" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_revisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_clauses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_makers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "requirement_certificates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "requirement_drafts" TO "pm_app";
--> statement-breakpoint
-- What is issued is evidence: no UPDATE and no DELETE.
--> statement-breakpoint
GRANT SELECT, INSERT ON "requirement_systems" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "requirement_revisions" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "requirement_clauses" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "requirement_makers" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "requirement_certificates" TO "pm_app";
--> statement-breakpoint
-- Nor may a line be added to a revision issued earlier: a child is written only by the
-- transaction that issued its revision, whose time `issued_at` is.
CREATE FUNCTION "public"."requirement_lines_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.requirement_revisions
		WHERE tenant_id = NEW.tenant_id AND id = NEW.revision_id AND issued_at = transaction_timestamp()
	) THEN
		RAISE EXCEPTION 'an issued revision never changes' USING ERRCODE = 'RQ001';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "requirement_clauses_issued" BEFORE INSERT ON "requirement_clauses"
	FOR EACH ROW EXECUTE FUNCTION "public"."requirement_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "requirement_makers_issued" BEFORE INSERT ON "requirement_makers"
	FOR EACH ROW EXECUTE FUNCTION "public"."requirement_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "requirement_certificates_issued" BEFORE INSERT ON "requirement_certificates"
	FOR EACH ROW EXECUTE FUNCTION "public"."requirement_lines_guard"();
