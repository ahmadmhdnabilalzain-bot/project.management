-- M16-2a (design material samples 2.4, 3.2, 3.3): the register of approved samples, class WSH,
-- and the pointer from a sample to the one it replaces.
-- Restore: while the three register tables are empty, drop them, the two functions below and the
-- column sample_revision_details.replaces_submittal_id.
ALTER TABLE "sample_revision_details" ADD COLUMN "replaces_submittal_id" uuid;
--> statement-breakpoint
ALTER TABLE "sample_revision_details" ADD CONSTRAINT "sample_revision_details_replaces_fk" FOREIGN KEY ("tenant_id","project_id","replaces_submittal_id") REFERENCES "public"."submittals"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "approved_sample_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_sample_id" uuid NOT NULL,
	"location_node_id" uuid NOT NULL,
	CONSTRAINT "approved_sample_areas_once_uq" UNIQUE("tenant_id","approved_sample_id","location_node_id")
);
--> statement-breakpoint
ALTER TABLE "approved_sample_areas" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "approved_sample_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_sample_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"source_revision_id" uuid NOT NULL,
	"source_revision_no" integer NOT NULL,
	"outcome" text NOT NULL,
	"outcome_letter" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"approved_on" date NOT NULL,
	"approved_by_org_id" uuid NOT NULL,
	"approved_by" uuid NOT NULL,
	"material_name_en" text,
	"material_name_ar" text,
	"manufacturer" text NOT NULL,
	"model_ref" text NOT NULL,
	"colour_finish" text,
	"supplier_name" text,
	"country_of_origin" text,
	"boq_item_ref" text,
	"spec_section" text,
	CONSTRAINT "approved_sample_versions_no_uq" UNIQUE("tenant_id","approved_sample_id","version_no"),
	CONSTRAINT "approved_sample_versions_revision_uq" UNIQUE("tenant_id","source_revision_id"),
	CONSTRAINT "approved_sample_versions_outcome_valid" CHECK ("approved_sample_versions"."outcome" in ('approved', 'approved_with_comments'))
);
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "approved_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submittal_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"category_code" text NOT NULL,
	"system_code" text NOT NULL,
	"discipline_code" text,
	"responsible_org_id" uuid NOT NULL,
	"submitted_by_org_id" uuid NOT NULL,
	"applies_project_wide" boolean NOT NULL,
	"status" text DEFAULT 'current' NOT NULL,
	"current_version_id" uuid NOT NULL,
	"replaces_sample_id" uuid,
	"superseded_by_sample_id" uuid,
	"withdrawn_reason" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	"ended_by_revision_id" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approved_samples_key_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "approved_samples_submittal_uq" UNIQUE("tenant_id","project_id","submittal_id"),
	CONSTRAINT "approved_samples_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "approved_samples_status_valid" CHECK ("approved_samples"."status" in ('current', 'superseded', 'withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "approved_samples" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "approved_sample_areas" ADD CONSTRAINT "approved_sample_areas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_areas" ADD CONSTRAINT "approved_sample_areas_sample_fk" FOREIGN KEY ("tenant_id","project_id","approved_sample_id") REFERENCES "public"."approved_samples"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_areas" ADD CONSTRAINT "approved_sample_areas_node_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" ADD CONSTRAINT "approved_sample_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" ADD CONSTRAINT "approved_sample_versions_sample_fk" FOREIGN KEY ("tenant_id","project_id","approved_sample_id") REFERENCES "public"."approved_samples"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" ADD CONSTRAINT "approved_sample_versions_approver_org_fk" FOREIGN KEY ("tenant_id","approved_by_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" ADD CONSTRAINT "approved_sample_versions_approver_fk" FOREIGN KEY ("tenant_id","approved_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_responsible_fk" FOREIGN KEY ("tenant_id","responsible_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_submitter_fk" FOREIGN KEY ("tenant_id","submitted_by_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_replaces_fk" FOREIGN KEY ("tenant_id","project_id","replaces_sample_id") REFERENCES "public"."approved_samples"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "approved_samples" ADD CONSTRAINT "approved_samples_superseded_by_fk" FOREIGN KEY ("tenant_id","project_id","superseded_by_sample_id") REFERENCES "public"."approved_samples"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "approved_samples_status_idx" ON "approved_samples" USING btree ("tenant_id","project_id","status","ref");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "approved_sample_areas" AS PERMISSIVE FOR ALL TO "pm_app" USING ("approved_sample_areas"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_sample_areas"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("approved_sample_areas"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_sample_areas"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "approved_sample_versions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("approved_sample_versions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_sample_versions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("approved_sample_versions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_sample_versions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "approved_samples" AS PERMISSIVE FOR ALL TO "pm_app" USING ("approved_samples"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_samples"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("approved_samples"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "approved_samples"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "approved_sample_areas" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "approved_sample_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "approved_samples" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The register is read by the whole project, so row security cannot say who writes it. These do:
-- the row is taken only from someone who can read the approved revision it speaks of, which is a
-- company that holds a grant on it.
CREATE FUNCTION "approved_sample_needs_an_approval"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.submittal_revisions r
		WHERE r.tenant_id = NEW.tenant_id AND r.project_id = NEW.project_id
			AND r.submittal_id = NEW.submittal_id AND r.state IN ('approved', 'approved_with_comments')
	) THEN
		RAISE EXCEPTION 'a register entry needs an approved sample' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "approved_samples_need_an_approval" BEFORE INSERT ON "approved_samples"
FOR EACH ROW EXECUTE FUNCTION "approved_sample_needs_an_approval"();
--> statement-breakpoint
CREATE FUNCTION "approved_version_follows_its_revision"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM public.submittal_revisions r
		JOIN public.approved_samples s ON s.submittal_id = r.submittal_id AND s.tenant_id = r.tenant_id
		WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.source_revision_id
			AND s.id = NEW.approved_sample_id AND r.state = NEW.outcome
	) THEN
		RAISE EXCEPTION 'a register version needs its approved revision' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "approved_sample_versions_follow_revision" BEFORE INSERT ON "approved_sample_versions"
FOR EACH ROW EXECUTE FUNCTION "approved_version_follows_its_revision"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "approved_samples" TO "pm_app";
--> statement-breakpoint
-- The reference and the companies that sent it are written once. The rest follows the latest
-- approval, whose facts are in its version.
GRANT UPDATE ("category_code", "system_code", "discipline_code", "responsible_org_id",
	"ended_by_revision_id", "status", "current_version_id", "replaces_sample_id", "superseded_by_sample_id",
	"withdrawn_reason", "withdrawn_at", "withdrawn_by", "applies_project_wide", "row_version",
	"updated_at") ON "approved_samples" TO "pm_app";
--> statement-breakpoint
-- A version is evidence: it is never changed.
GRANT SELECT, INSERT ON "approved_sample_versions" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "approved_sample_areas" TO "pm_app";
