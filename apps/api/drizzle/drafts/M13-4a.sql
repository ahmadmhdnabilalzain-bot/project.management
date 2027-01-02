-- M13-4a: the extension of time record. Needs M13-1a.
CREATE TABLE "eot_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_kind" text DEFAULT 'main' NOT NULL,
	"ref" text,
	"title_en" text,
	"title_ar" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"cause_party" text NOT NULL,
	"neutral_cause" text,
	"days_claimed" integer,
	"days_determined" integer,
	"days_accepted" integer,
	"notice_served_on" date,
	"notice_served_to" text,
	"notice_clause_ref" text,
	"entitlement_clause_ref" text,
	"climatic_data_ref" text,
	"has_cost" boolean DEFAULT false NOT NULL,
	"owner_acceptance_required" boolean,
	"raised_by_org_id" uuid NOT NULL,
	"raised_by_participant_id" uuid NOT NULL,
	"shared_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "eot_claims_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "eot_claims_tenant_contract_id_uq" UNIQUE("tenant_id","contract_id","id"),
	CONSTRAINT "eot_claims_contract_kind_main" CHECK ("eot_claims"."contract_kind" = 'main'),
	CONSTRAINT "eot_claims_title_given" CHECK (coalesce(btrim("eot_claims"."title_en"), '') <> '' or coalesce(btrim("eot_claims"."title_ar"), '') <> ''),
	CONSTRAINT "eot_claims_status_valid" CHECK ("eot_claims"."status" in ('draft', 'notice_served', 'submitted', 'under_assessment', 'determined', 'awaiting_owner', 'accepted', 'rejected', 'returned', 'withdrawn')),
	CONSTRAINT "eot_claims_cause_valid" CHECK ("eot_claims"."cause_party" in ('owner', 'consultant', 'main_contractor', 'mep_contractor', 'subcontractor', 'supplier', 'authority', 'neutral', 'unknown')),
	CONSTRAINT "eot_claims_neutral_valid" CHECK ("eot_claims"."neutral_cause" in ('weather', 'force_majeure', 'other')),
	CONSTRAINT "eot_claims_neutral_named" CHECK (("eot_claims"."cause_party" = 'neutral') = ("eot_claims"."neutral_cause" is not null)),
	CONSTRAINT "eot_claims_days_valid" CHECK ("eot_claims"."days_claimed" between 1 and 3650 and "eot_claims"."days_determined" between 0 and 3650 and "eot_claims"."days_accepted" between 0 and 3650),
	CONSTRAINT "eot_claims_served_to_valid" CHECK ("eot_claims"."notice_served_to" in ('employer', 'engineer', 'both')),
	CONSTRAINT "eot_claims_clause_named" CHECK ("eot_claims"."notice_served_on" is null or coalesce(btrim("eot_claims"."notice_clause_ref"), '') <> ''),
	CONSTRAINT "eot_claims_served_to_named" CHECK ("eot_claims"."notice_served_on" is null or "eot_claims"."notice_served_to" is not null),
	CONSTRAINT "eot_claims_shared_unless_draft" CHECK ("eot_claims"."status" in ('draft', 'withdrawn') or "eot_claims"."shared_at" is not null),
	CONSTRAINT "eot_claims_row_version_positive" CHECK ("eot_claims"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "eot_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "eot_claim_variation_links" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"eot_claim_id" uuid NOT NULL,
	"variation_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eot_claim_variation_links_pk" PRIMARY KEY("tenant_id","eot_claim_id","variation_id"),
	CONSTRAINT "eot_claim_variation_links_relation_valid" CHECK ("eot_claim_variation_links"."relation" in ('results_from', 'supports'))
);
--> statement-breakpoint
ALTER TABLE "eot_claim_variation_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "eot_claims" ADD CONSTRAINT "eot_claims_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claims" ADD CONSTRAINT "eot_claims_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claims" ADD CONSTRAINT "eot_claims_contract_kind_fk" FOREIGN KEY ("tenant_id","contract_id","contract_kind") REFERENCES "public"."contract"("tenant_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claims" ADD CONSTRAINT "eot_claims_raised_by_fk" FOREIGN KEY ("tenant_id","project_id","raised_by_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claim_variation_links" ADD CONSTRAINT "eot_claim_variation_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claim_variation_links" ADD CONSTRAINT "eot_claim_variation_links_claim_fk" FOREIGN KEY ("tenant_id","contract_id","eot_claim_id") REFERENCES "public"."eot_claims"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eot_claim_variation_links" ADD CONSTRAINT "eot_claim_variation_links_variation_fk" FOREIGN KEY ("tenant_id","contract_id","variation_id") REFERENCES "public"."variations"("tenant_id","contract_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eot_claims_ref_uq" ON "eot_claims" USING btree ("tenant_id","project_id","ref") WHERE "eot_claims"."ref" is not null;--> statement-breakpoint
CREATE INDEX "eot_claims_list_idx" ON "eot_claims" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "eot_claim_variation_links_variation_idx" ON "eot_claim_variation_links" USING btree ("tenant_id","variation_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "eot_claims" AS PERMISSIVE FOR ALL TO "pm_app" USING ("eot_claims"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "eot_claims"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("eot_claims"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "eot_claims"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "eot_claim_draft_private" ON "eot_claims" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "eot_claims"."shared_at" is null then "eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid else true end);--> statement-breakpoint
CREATE POLICY "eot_claim_contractor_insert" ON "eot_claims" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "eot_claim_party_update" ON "eot_claims" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK ("eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "eot_claim_variation_links" AS PERMISSIVE FOR ALL TO "pm_app" USING ("eot_claim_variation_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "eot_claim_variation_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("eot_claim_variation_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "eot_claim_variation_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "eot_link_visible" ON "eot_claim_variation_links" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from eot_claims c where c.tenant_id = "eot_claim_variation_links"."tenant_id" and c.id = "eot_claim_variation_links"."eot_claim_id") and exists (select 1 from variations v where v.tenant_id = "eot_claim_variation_links"."tenant_id" and v.id = "eot_claim_variation_links"."variation_id"));--> statement-breakpoint
CREATE POLICY "eot_link_own_claim" ON "eot_claim_variation_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from eot_claims c where c.tenant_id = "eot_claim_variation_links"."tenant_id" and c.id = "eot_claim_variation_links"."eot_claim_id") and exists (select 1 from variations v where v.tenant_id = "eot_claim_variation_links"."tenant_id" and v.id = "eot_claim_variation_links"."variation_id") and exists (select 1 from eot_claims c where c.tenant_id = "eot_claim_variation_links"."tenant_id" and c.id = "eot_claim_variation_links"."eot_claim_id" and c.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and c.status in ('draft', 'notice_served')));
--> statement-breakpoint
ALTER TABLE "eot_claims" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "eot_claim_variation_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Time only: nobody writes the determination, the acceptance or the decision date in this slice.
REVOKE ALL ON "eot_claims", "eot_claim_variation_links" FROM "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "eot_claims", "eot_claim_variation_links" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("ref", "title_en", "title_ar", "status", "cause_party", "neutral_cause", "days_claimed", "notice_served_on", "notice_served_to", "notice_clause_ref", "entitlement_clause_ref", "climatic_data_ref", "has_cost", "owner_acceptance_required", "shared_at", "submitted_at", "updated_at", "row_version") ON "eot_claims" TO "pm_app";--> statement-breakpoint
CREATE FUNCTION "public"."eot_claims_start_as_draft"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'draft' OR NEW.ref IS NOT NULL OR NEW.shared_at IS NOT NULL
     OR NEW.submitted_at IS NOT NULL OR NEW.decided_at IS NOT NULL
     OR NEW.owner_acceptance_required IS NOT NULL OR NEW.days_determined IS NOT NULL
     OR NEW.days_accepted IS NOT NULL OR NEW.notice_served_on IS NOT NULL THEN
    RAISE EXCEPTION 'a claim starts as a draft' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."eot_claims_start_as_draft"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "eot_claims_start_as_draft" BEFORE INSERT ON "eot_claims"
  FOR EACH ROW EXECUTE FUNCTION "public"."eot_claims_start_as_draft"();--> statement-breakpoint
CREATE FUNCTION "public"."eot_claims_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  -- The approval chain is the next slice: until then a submitted claim is not changed.
  IF OLD.status NOT IN ('draft', 'notice_served') THEN
    RAISE EXCEPTION 'a submitted or withdrawn claim is not changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status NOT IN ('draft', 'notice_served', 'submitted', 'withdrawn')
     OR (OLD.status = 'notice_served' AND NEW.status = 'draft') THEN
    RAISE EXCEPTION 'a claim does not take this step' USING ERRCODE = 'check_violation';
  END IF;
  -- A served notice is a fact the other side has read: corrected, never taken away.
  IF (NEW.status = 'draft' AND NEW.notice_served_on IS NOT NULL)
     OR (NEW.status = 'notice_served' AND NEW.notice_served_on IS NULL)
     OR (OLD.notice_served_on IS NOT NULL AND NEW.notice_served_on IS NULL) THEN
    RAISE EXCEPTION 'a notice is served or it is not' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.shared_at IS NOT NULL AND NEW.shared_at IS DISTINCT FROM OLD.shared_at
     OR NEW.shared_at IS NOT NULL AND NEW.status NOT IN ('notice_served', 'submitted') AND OLD.shared_at IS NULL THEN
    RAISE EXCEPTION 'a claim is shown by its notice or its submission' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'submitted' AND (NEW.ref IS DISTINCT FROM OLD.ref
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.owner_acceptance_required IS DISTINCT FROM OLD.owner_acceptance_required) THEN
    RAISE EXCEPTION 'only a submission numbers and dates a claim' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'submitted' THEN
    -- No policy lets the owner's acceptance be dropped yet, so it is asked for.
    IF NEW.ref IS NULL OR NEW.submitted_at IS NULL OR NEW.days_claimed IS NULL
       OR NEW.owner_acceptance_required IS NOT TRUE THEN
      RAISE EXCEPTION 'a submission is numbered, dated and states its days' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM eot_claim_variation_links l
        JOIN variations v ON v.tenant_id = l.tenant_id AND v.id = l.variation_id
       WHERE l.tenant_id = NEW.tenant_id AND l.eot_claim_id = NEW.id
         AND v.shared_at IS NOT NULL AND v.status <> 'withdrawn') THEN
      RAISE EXCEPTION 'a claim rests on a basis' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."eot_claims_keep_history"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "eot_claims_keep_history" BEFORE UPDATE ON "eot_claims"
  FOR EACH ROW EXECUTE FUNCTION "public"."eot_claims_keep_history"();
