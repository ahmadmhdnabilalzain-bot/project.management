-- M13-2a: the approval chain of a variation (design docs/design/variations-and-deviations.md §5).
-- The register gains the statuses of the chain, the instance it runs on and the day it was approved.
-- Needs M13-1a, which is numbered first.
ALTER TABLE "variations" ADD COLUMN "discipline_code" text;--> statement-breakpoint
ALTER TABLE "variations" ADD COLUMN "location_node_id" uuid;--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "variations_location_idx" ON "variations" USING btree ("tenant_id","project_id","location_node_id");--> statement-breakpoint
GRANT UPDATE ("discipline_code", "location_node_id") ON "variations" TO "pm_app";--> statement-breakpoint
ALTER TABLE "variations" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "variations" ADD COLUMN "workflow_instance_id" uuid;--> statement-breakpoint
ALTER TABLE "variations" DROP CONSTRAINT "variations_status_valid";--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_status_valid" CHECK ("variations"."status" in ('draft', 'notified', 'proposal_submitted', 'under_assessment', 'awaiting_owner', 'approved', 'rejected', 'returned', 'withdrawn'));--> statement-breakpoint
ALTER TABLE "variations" ADD CONSTRAINT "variations_approved_is_dated" CHECK (("variations"."status" = 'approved') = ("variations"."decided_at" is not null));--> statement-breakpoint
ALTER TABLE "variation_cost_entries" DROP CONSTRAINT "variation_cost_entries_kind_valid";--> statement-breakpoint
ALTER TABLE "variation_cost_entries" ADD CONSTRAINT "variation_cost_entries_kind_valid" CHECK ("variation_cost_entries"."kind" in ('estimate', 'quotation', 'revised_quotation'));--> statement-breakpoint
GRANT UPDATE ("decided_at", "workflow_instance_id") ON "variations" TO "pm_app";--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."variations_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status IN ('approved', 'withdrawn') THEN
    RAISE EXCEPTION 'an approved or withdrawn variation is not changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (CASE OLD.status
       WHEN 'draft' THEN NEW.status IN ('notified', 'proposal_submitted', 'withdrawn')
       WHEN 'notified' THEN NEW.status IN ('proposal_submitted', 'withdrawn')
       WHEN 'proposal_submitted' THEN
         NEW.status IN ('under_assessment', 'awaiting_owner', 'draft', 'withdrawn')
       WHEN 'under_assessment' THEN
         NEW.status IN ('awaiting_owner', 'approved', 'rejected', 'returned', 'draft', 'withdrawn')
       WHEN 'awaiting_owner' THEN
         NEW.status IN ('approved', 'rejected', 'returned', 'withdrawn')
       WHEN 'returned' THEN NEW.status IN ('proposal_submitted', 'withdrawn')
       WHEN 'rejected' THEN NEW.status IN ('proposal_submitted', 'withdrawn')
       ELSE false
     END) THEN
    RAISE EXCEPTION 'a variation does not go that way' USING ERRCODE = 'check_violation';
  END IF;
  -- The early warning is a fact once anything was submitted, also after a recall.
  IF (OLD.status NOT IN ('draft', 'notified') OR OLD.submitted_at IS NOT NULL) AND
     (NEW.awareness_date, NEW.early_warning_served_on, NEW.early_warning_served_to)
     IS DISTINCT FROM
     (OLD.awareness_date, OLD.early_warning_served_on, OLD.early_warning_served_to) THEN
    RAISE EXCEPTION 'a submitted variation keeps its early warning' USING ERRCODE = 'check_violation';
  END IF;
  -- Who must approve and when it was sent are written by a submission alone.
  IF (NEW.owner_approval_required, NEW.submitted_at)
       IS DISTINCT FROM (OLD.owner_approval_required, OLD.submitted_at)
     AND NOT (NEW.status = 'proposal_submitted'
              AND OLD.status IN ('draft', 'notified', 'returned', 'rejected')) THEN
    RAISE EXCEPTION 'a submission fixes its owner rule and date' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.shared_at IS NOT NULL AND NEW.shared_at IS DISTINCT FROM OLD.shared_at THEN
    RAISE EXCEPTION 'a shared variation stays shared' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.ref IS NOT NULL AND NEW.ref IS DISTINCT FROM OLD.ref THEN
    RAISE EXCEPTION 'a number is never changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status NOT IN ('draft', 'notified', 'returned', 'rejected') AND
     (NEW.title_en, NEW.title_ar, NEW.description, NEW.lang, NEW.cause,
      NEW.time_effect_days_claimed, NEW.affects_completion,
      NEW.discipline_code, NEW.location_node_id)
     IS DISTINCT FROM
     (OLD.title_en, OLD.title_ar, OLD.description, OLD.lang, OLD.cause,
      OLD.time_effect_days_claimed, OLD.affects_completion,
      OLD.discipline_code, OLD.location_node_id) THEN
    RAISE EXCEPTION 'a submitted variation keeps its words' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.has_cost AND NOT NEW.has_cost THEN
    RAISE EXCEPTION 'a price is not unsaid' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.has_cost AND NOT OLD.has_cost AND NOT EXISTS (
    SELECT 1 FROM public.variation_commercial c
     WHERE c.tenant_id = NEW.tenant_id AND c.variation_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'has_cost follows the price row' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- Who may move the status where. The raising company never answers its own variation; a reviewer's
-- company changes the status and nothing else; where the owner must approve, only the employer can.
CREATE FUNCTION "public"."variations_guard_review"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  own boolean := OLD.raised_by_org_id IS NOT DISTINCT FROM
    nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
  IF own THEN
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'rejected', 'returned') THEN
      RAISE EXCEPTION 'a company does not answer its own variation' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'decided_at', 'row_version', 'updated_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'decided_at', 'row_version', 'updated_at']) THEN
    RAISE EXCEPTION 'a reviewer changes the status and nothing else' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status NOT IN ('under_assessment', 'awaiting_owner')
     OR NEW.status NOT IN ('under_assessment', 'awaiting_owner', 'approved', 'rejected', 'returned') THEN
    RAISE EXCEPTION 'a reviewer answers only a variation in review' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'approved' AND OLD.owner_approval_required IS NOT FALSE AND NOT EXISTS (
    SELECT 1 FROM public.contract_party c
     WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id AND c.role = 'employer'
       AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
  ) THEN
    RAISE EXCEPTION 'the owner approves this variation' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."variations_guard_review"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "variations_guard_review" BEFORE UPDATE ON "variations"
  FOR EACH ROW EXECUTE FUNCTION "public"."variations_guard_review"();--> statement-breakpoint
DROP POLICY "variation_contractor_update" ON "variations";--> statement-breakpoint
CREATE POLICY "variation_party_update" ON "variations" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (case when "variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) else "variations"."status" in ('under_assessment', 'awaiting_owner') and exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end) WITH CHECK (case when "variations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) else exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end);--> statement-breakpoint
DROP POLICY "variation_price_insert" ON "variation_commercial";--> statement-breakpoint
CREATE POLICY "variation_price_insert" ON "variation_commercial" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified', 'returned', 'rejected')));--> statement-breakpoint
DROP POLICY "variation_price_update" ON "variation_commercial";--> statement-breakpoint
CREATE POLICY "variation_price_update" ON "variation_commercial" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified', 'returned', 'rejected'))) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_commercial"."tenant_id" and c.contract_id = "variation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and v.status in ('draft', 'notified', 'returned', 'rejected')));--> statement-breakpoint
DROP POLICY "variation_price_insert" ON "variation_cost_entries";--> statement-breakpoint
CREATE POLICY "variation_price_insert" ON "variation_cost_entries" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "variation_cost_entries"."tenant_id" and c.contract_id = "variation_cost_entries"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "variation_cost_entries"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from variations v where v.tenant_id = "variation_cost_entries"."tenant_id" and v.id = "variation_cost_entries"."variation_id" and v.status in ('draft', 'notified', 'returned', 'rejected')));--> statement-breakpoint
DROP POLICY "variation_working_price" ON "variation_commercial";--> statement-breakpoint
CREATE POLICY "variation_working_price" ON "variation_commercial" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from variations v where v.tenant_id = "variation_commercial"."tenant_id" and v.id = "variation_commercial"."variation_id" and case when v.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid then true else v.status in ('proposal_submitted', 'under_assessment', 'awaiting_owner', 'approved') end));
