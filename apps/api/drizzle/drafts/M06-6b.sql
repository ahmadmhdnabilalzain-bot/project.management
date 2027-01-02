CREATE TABLE "dsr_amendments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"amendment_no" integer NOT NULL,
	"reason" text NOT NULL,
	"lang" text DEFAULT 'en' NOT NULL,
	"field_changes" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "dsr_amendments_number_uq" UNIQUE("tenant_id","report_id","amendment_no"),
	CONSTRAINT "dsr_amendments_reason_text" CHECK ("dsr_amendments"."reason" is null or (length("dsr_amendments"."reason") between 1 and 4000 and "dsr_amendments"."reason" ~ '[^[:space:]]')),
	CONSTRAINT "dsr_amendments_lang_valid" CHECK ("dsr_amendments"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "dsr_amendments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_amendments" ADD CONSTRAINT "dsr_amendments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_amendments" ADD CONSTRAINT "dsr_amendments_report_fk" FOREIGN KEY ("tenant_id","project_id","report_id") REFERENCES "public"."daily_site_reports"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_amendments" ADD CONSTRAINT "dsr_amendments_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_amendments" ADD CONSTRAINT "dsr_amendments_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_amendments" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_amendments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_amendments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_amendments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_amendments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_amendments_own_insert" ON "dsr_amendments" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_amendments"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
ALTER TABLE "dsr_amendments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE FUNCTION "dsr_amendments_guard"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM public.dsr_refuse('an amendment is never changed or removed');
  END IF;
  -- Only a locked report is amended; the row lock makes the amendments of one report take turns.
  IF NOT EXISTS (
    SELECT 1 FROM public.daily_site_reports r
     WHERE r.id = NEW.report_id AND r.status = 'locked'
  ) THEN
    PERFORM public.dsr_refuse('only a locked report is amended');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dsr_sections s
     WHERE s.id = NEW.section_id AND s.report_id = NEW.report_id
  ) THEN
    PERFORM public.dsr_refuse('the section is of another report');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.dsr_sections s
     WHERE s.id = NEW.section_id AND s.status = 'not_reporting'
  ) THEN
    PERFORM public.dsr_refuse('the report went without this section');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "dsr_amendments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "dsr_amendments"
  FOR EACH ROW EXECUTE FUNCTION "dsr_amendments_guard"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_amendments" TO "pm_app";
