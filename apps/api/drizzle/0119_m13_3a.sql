-- M13-3a: the register of departures from the specification (design
-- docs/design/variations-and-deviations.md §4, §5.4). The register row holds no money; the cost
-- effect is a CON sibling. Needs M13-1a and M13-2a, which are numbered first.
CREATE TABLE "deviations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_kind" text DEFAULT 'main' NOT NULL,
	"ref" text,
	"source_kind" text NOT NULL,
	"source_record_id" uuid,
	"source_revision_no" integer,
	"spec_section_ref" text,
	"title_en" text,
	"title_ar" text,
	"description" text DEFAULT '' NOT NULL,
	"lang" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"affects_authority_approval" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'raised' NOT NULL,
	"has_cost" boolean DEFAULT false NOT NULL,
	"owner_approval_required" boolean,
	"decision" text,
	"conditions" text,
	"conditions_met_at" timestamp with time zone,
	"no_adjustment_reason" text,
	"end_reason" text,
	"resulting_variation_id" uuid,
	"discipline_code" text,
	"location_node_id" uuid,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by_participant_id" uuid NOT NULL,
	"workflow_instance_id" uuid,
	"decided_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "deviations_tenant_contract_id_uq" UNIQUE("tenant_id","contract_id","id"),
	CONSTRAINT "deviations_contract_kind_main" CHECK ("deviations"."contract_kind" = 'main'),
	CONSTRAINT "deviations_title_given" CHECK (coalesce(btrim("deviations"."title_en"), '') <> '' or coalesce(btrim("deviations"."title_ar"), '') <> ''),
	CONSTRAINT "deviations_lang_valid" CHECK ("deviations"."lang" in ('en', 'ar')),
	CONSTRAINT "deviations_source_kind_valid" CHECK ("deviations"."source_kind" in ('submittal_review', 'substitution_request', 'value_engineering', 'technical_query', 'sample_mismatch', 'unapproved_site')),
	CONSTRAINT "deviations_category_valid" CHECK ("deviations"."category" in ('material_substitution', 'dimension_or_tolerance', 'method', 'performance', 'finish_or_appearance', 'quality_grade', 'other')),
	CONSTRAINT "deviations_severity_valid" CHECK ("deviations"."severity" in ('minor', 'major', 'critical')),
	CONSTRAINT "deviations_status_valid" CHECK ("deviations"."status" in ('raised', 'under_assessment', 'awaiting_owner', 'accepted', 'rejected', 'ratified_as_variation', 'closed', 'withdrawn', 'superseded')),
	CONSTRAINT "deviations_decision_valid" CHECK ("deviations"."decision" in ('accepted', 'accepted_with_conditions', 'rejected_rework', 'ratified_as_variation')),
	CONSTRAINT "deviations_mismatch_has_place" CHECK ("deviations"."source_kind" <> 'sample_mismatch' or "deviations"."location_node_id" is not null),
	CONSTRAINT "deviations_conditions_stated" CHECK ("deviations"."decision" is distinct from 'accepted_with_conditions' or coalesce(btrim("deviations"."conditions"), '') <> ''),
	CONSTRAINT "deviations_row_version_positive" CHECK ("deviations"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "deviations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "deviation_commercial" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"deviation_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"cost_impact_minor" bigint NOT NULL,
	"contractor_share_minor" bigint,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by_participant_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "deviation_commercial_pk" PRIMARY KEY("tenant_id","deviation_id"),
	CONSTRAINT "deviation_commercial_currency_valid" CHECK ("deviation_commercial"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "deviation_commercial" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_approval_policies" ADD COLUMN "owner_reserved_deviation_severities" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_contract_kind_fk" FOREIGN KEY ("tenant_id","contract_id","contract_kind") REFERENCES "public"."contract"("tenant_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_variation_fk" FOREIGN KEY ("tenant_id","contract_id","resulting_variation_id") REFERENCES "public"."variations"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviations" ADD CONSTRAINT "deviations_raised_by_fk" FOREIGN KEY ("tenant_id","project_id","raised_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviation_commercial" ADD CONSTRAINT "deviation_commercial_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviation_commercial" ADD CONSTRAINT "deviation_commercial_deviation_fk" FOREIGN KEY ("tenant_id","contract_id","deviation_id") REFERENCES "public"."deviations"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deviations_ref_uq" ON "deviations" USING btree ("tenant_id","project_id","ref") WHERE "deviations"."ref" is not null;--> statement-breakpoint
CREATE INDEX "deviations_list_idx" ON "deviations" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "deviations_location_idx" ON "deviations" USING btree ("tenant_id","project_id","location_node_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "deviations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("deviations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("deviations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deviation_own_name" ON "deviations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("deviations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "deviations"."raised_by_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "deviation_party_raises" ON "deviations" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (case when "deviations"."source_kind" = 'sample_mismatch' then true else exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) end);--> statement-breakpoint
CREATE POLICY "deviation_party_update" ON "deviations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (case when "deviations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) when exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) then true else exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end) WITH CHECK (case when "deviations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) when exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) then true else exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "deviation_commercial" AS PERMISSIVE FOR ALL TO "pm_app" USING ("deviation_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviation_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("deviation_commercial"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviation_commercial"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "deviation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "con_money_side" ON "deviation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "deviation_visible" ON "deviation_commercial" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id")) WITH CHECK (exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id"));--> statement-breakpoint
CREATE POLICY "deviation_cost_insert" ON "deviation_commercial" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status = 'raised'));--> statement-breakpoint
CREATE POLICY "deviation_cost_update" ON "deviation_commercial" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status = 'raised')) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status = 'raised'));--> statement-breakpoint
ALTER TABLE "deviations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deviation_commercial" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION "public"."deviations_start_as_raised"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'raised' OR NEW.ref IS NOT NULL OR NEW.has_cost OR NEW.decision IS NOT NULL
     OR NEW.owner_approval_required IS NOT NULL OR NEW.resulting_variation_id IS NOT NULL
     OR NEW.workflow_instance_id IS NOT NULL OR NEW.decided_at IS NOT NULL
     -- Words that only a later step writes, through the money guard.
     OR NEW.conditions IS NOT NULL OR NEW.no_adjustment_reason IS NOT NULL
     OR NEW.end_reason IS NOT NULL THEN
    RAISE EXCEPTION 'a deviation starts as raised' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."deviations_start_as_raised"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "deviations_start_as_raised" BEFORE INSERT ON "deviations"
  FOR EACH ROW EXECUTE FUNCTION "public"."deviations_start_as_raised"();--> statement-breakpoint
CREATE FUNCTION "public"."deviations_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status IN ('closed', 'withdrawn', 'superseded') THEN
    RAISE EXCEPTION 'an ended deviation is not changed' USING ERRCODE = 'check_violation';
  END IF;
  -- This slice has no assessment: a finding is only taken back by its raiser, or marked a
  -- duplicate by a consultant or the owner's manager on the contract. The assessment slice widens
  -- this together with who may decide, and grants the decision columns then.
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'raised' AND (CASE NEW.status
       WHEN 'withdrawn' THEN
         OLD.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
       WHEN 'superseded' THEN EXISTS (
         SELECT 1 FROM public.contract_party c
          WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id
            AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
            AND c.role IN ('engineer', 'pmc'))
       ELSE false
     END)) THEN
    RAISE EXCEPTION 'a deviation does not go that way' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.end_reason IS DISTINCT FROM OLD.end_reason AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a reason is given with the step' USING ERRCODE = 'check_violation';
  END IF;
  -- What was found, and how grave it is, is said by the company that found it.
  IF (NEW.title_en, NEW.title_ar, NEW.description, NEW.lang, NEW.category, NEW.severity,
      NEW.spec_section_ref, NEW.affects_authority_approval, NEW.discipline_code,
      NEW.location_node_id)
     IS DISTINCT FROM
     (OLD.title_en, OLD.title_ar, OLD.description, OLD.lang, OLD.category, OLD.severity,
      OLD.spec_section_ref, OLD.affects_authority_approval, OLD.discipline_code,
      OLD.location_node_id)
     AND OLD.raised_by_org_id IS DISTINCT FROM
         nullif(current_setting('app.party_org_id', true), '')::uuid
  THEN
    RAISE EXCEPTION 'only its raiser changes a finding' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.has_cost AND NOT NEW.has_cost THEN
    RAISE EXCEPTION 'a cost is not unsaid' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.has_cost AND NOT OLD.has_cost AND NOT EXISTS (
    SELECT 1 FROM public.deviation_commercial c
     WHERE c.tenant_id = NEW.tenant_id AND c.deviation_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'has_cost follows the cost row' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."deviations_keep_history"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "deviations_keep_history" BEFORE UPDATE ON "deviations"
  FOR EACH ROW EXECUTE FUNCTION "public"."deviations_keep_history"();--> statement-breakpoint
-- Runs as the writer, so the register's own policies apply to the update.
CREATE FUNCTION "public"."deviations_mark_priced"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.deviations SET has_cost = true
   WHERE tenant_id = NEW.tenant_id AND id = NEW.deviation_id AND NOT has_cost;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."deviations_mark_priced"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "deviation_commercial_marks_priced" AFTER INSERT ON "deviation_commercial"
  FOR EACH ROW EXECUTE FUNCTION "public"."deviations_mark_priced"();--> statement-breakpoint
GRANT SELECT, INSERT ON "deviations", "deviation_commercial" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("title_en", "title_ar", "description", "lang", "category", "severity", "spec_section_ref", "affects_authority_approval", "status", "has_cost", "discipline_code", "location_node_id", "end_reason", "updated_at", "row_version") ON "deviations" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("currency", "cost_impact_minor", "contractor_share_minor", "notes", "updated_by_participant_id", "updated_at", "row_version") ON "deviation_commercial" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("owner_reserved_deviation_severities") ON "contract_approval_policies" TO "pm_app";
