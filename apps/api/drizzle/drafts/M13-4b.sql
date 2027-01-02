-- M13-4b: the determination and acceptance of a claim. Needs M13-4a and M13-3b.
ALTER TABLE "eot_claims" ADD COLUMN "workflow_instance_id" uuid;--> statement-breakpoint
ALTER POLICY "eot_claim_party_update" ON "eot_claims" TO pm_app USING (case when "eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) else "eot_claims"."status" in ('under_assessment', 'awaiting_owner') and exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end) WITH CHECK (case when "eot_claims"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) else exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'engineer', 'pmc')) and exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) end);--> statement-breakpoint
ALTER POLICY "eot_link_own_claim" ON "eot_claim_variation_links" TO pm_app WITH CHECK (exists (select 1 from eot_claims c where c.tenant_id = "eot_claim_variation_links"."tenant_id" and c.id = "eot_claim_variation_links"."eot_claim_id") and exists (select 1 from variations v where v.tenant_id = "eot_claim_variation_links"."tenant_id" and v.id = "eot_claim_variation_links"."variation_id") and exists (select 1 from eot_claims c where c.tenant_id = "eot_claim_variation_links"."tenant_id" and c.id = "eot_claim_variation_links"."eot_claim_id" and c.raised_by_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and c.status in ('draft', 'notice_served', 'returned', 'rejected')));
--> statement-breakpoint
-- Who moves a claim where (design variations-and-deviations §6.2), now with its approval chain.
CREATE OR REPLACE FUNCTION "public"."eot_claims_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  own boolean := OLD.raised_by_org_id IS NOT DISTINCT FROM party;
  assessor boolean;
  employer boolean;
  submitting boolean := NEW.status = 'submitted' AND OLD.status IS DISTINCT FROM 'submitted';
BEGIN
  IF OLD.status IN ('accepted', 'withdrawn') THEN
    RAISE EXCEPTION 'an ended claim is not changed' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(bool_or(c.role IN ('engineer', 'pmc')), false),
         coalesce(bool_or(c.role = 'employer'), false)
    INTO assessor, employer
    FROM public.contract_party c
   WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id
     AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (CASE OLD.status
       WHEN 'draft' THEN own AND NEW.status IN ('notice_served', 'submitted', 'withdrawn')
       WHEN 'notice_served' THEN own AND NEW.status IN ('submitted', 'withdrawn')
       WHEN 'returned' THEN own AND NEW.status = 'submitted'
       WHEN 'rejected' THEN own AND NEW.status = 'submitted'
       -- The consultant's step opens in the submitter's own request.
       WHEN 'submitted' THEN own AND NEW.status = 'under_assessment'
       WHEN 'under_assessment' THEN
         assessor AND NEW.status IN ('awaiting_owner', 'returned', 'rejected')
       WHEN 'awaiting_owner' THEN employer AND NEW.status IN ('accepted', 'rejected')
       ELSE false END) THEN
    RAISE EXCEPTION 'a claim does not take this step' USING ERRCODE = 'check_violation';
  END IF;

  -- What is claimed is the contractor's to say, and only while the claim is in its hands.
  IF (NEW.title_en, NEW.title_ar, NEW.cause_party, NEW.neutral_cause, NEW.days_claimed,
      NEW.notice_served_on, NEW.notice_served_to, NEW.notice_clause_ref,
      NEW.entitlement_clause_ref, NEW.climatic_data_ref, NEW.has_cost)
     IS DISTINCT FROM
     (OLD.title_en, OLD.title_ar, OLD.cause_party, OLD.neutral_cause, OLD.days_claimed,
      OLD.notice_served_on, OLD.notice_served_to, OLD.notice_clause_ref,
      OLD.entitlement_clause_ref, OLD.climatic_data_ref, OLD.has_cost)
     AND NOT (own AND OLD.status IN ('draft', 'notice_served', 'returned', 'rejected')) THEN
    RAISE EXCEPTION 'only its raiser changes a claim, while it holds it' USING ERRCODE = 'check_violation';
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
  IF NOT submitting AND (NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.owner_acceptance_required IS DISTINCT FROM OLD.owner_acceptance_required) THEN
    RAISE EXCEPTION 'only a submission dates a claim' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.ref IS DISTINCT FROM OLD.ref AND NOT (submitting AND OLD.ref IS NULL) THEN
    RAISE EXCEPTION 'a claim is numbered once' USING ERRCODE = 'check_violation';
  END IF;
  IF submitting THEN
    -- No policy lets the owner's acceptance be dropped yet, so it is asked for.
    IF NEW.ref IS NULL OR NEW.submitted_at IS NULL OR NEW.days_claimed IS NULL
       OR NEW.owner_acceptance_required IS NOT TRUE OR NEW.days_determined IS NOT NULL
       OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a submission is numbered, dated and states its days' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM eot_claim_variation_links l
        JOIN variations v ON v.tenant_id = l.tenant_id AND v.id = l.variation_id
       WHERE l.tenant_id = NEW.tenant_id AND l.eot_claim_id = NEW.id
         AND v.shared_at IS NOT NULL AND v.status <> 'withdrawn') THEN
      RAISE EXCEPTION 'a claim rests on a basis' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    -- The consultant states the days while the claim is with it, and unsays them on sending back.
    IF NEW.days_determined IS DISTINCT FROM OLD.days_determined
       AND NOT (assessor AND OLD.status = 'under_assessment') THEN
      RAISE EXCEPTION 'the consultant determines the days' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'awaiting_owner' AND NEW.days_determined IS NULL THEN
      RAISE EXCEPTION 'the owner accepts a determined claim' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status = 'accepted' THEN
    IF NEW.days_accepted IS DISTINCT FROM OLD.days_determined OR NEW.decided_at IS NULL THEN
      RAISE EXCEPTION 'what was determined is what is accepted' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.days_accepted IS DISTINCT FROM OLD.days_accepted THEN
    RAISE EXCEPTION 'only an acceptance grants days' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT submitting AND NEW.decided_at IS DISTINCT FROM OLD.decided_at
     AND NOT (NEW.status IN ('accepted', 'rejected', 'returned') AND NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'a decision is dated with its step' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.workflow_instance_id IS DISTINCT FROM OLD.workflow_instance_id
     AND NOT (own AND OLD.workflow_instance_id IS NULL AND OLD.status = 'under_assessment') THEN
    RAISE EXCEPTION 'a chain is bound once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
GRANT UPDATE ("days_determined", "days_accepted", "decided_at", "workflow_instance_id") ON "eot_claims" TO "pm_app";
