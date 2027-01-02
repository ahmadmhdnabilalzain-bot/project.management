-- M13-2b: once a price is submitted, only the owner rejects.
CREATE OR REPLACE FUNCTION "public"."variations_guard_review"() RETURNS trigger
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
  IF NEW.status = 'approved' AND NOT EXISTS (
    SELECT 1 FROM public.contract_party c
     WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id AND c.role = 'employer'
       AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
  ) THEN
    RAISE EXCEPTION 'the owner approves this variation' USING ERRCODE = 'check_violation';
  END IF;
  -- A consultant reads no price, so does not end a priced proposal (L-086).
  IF NEW.status = 'rejected' AND OLD.has_cost AND NOT EXISTS (
    SELECT 1 FROM public.contract_party c
     WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id AND c.role = 'employer'
       AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
  ) THEN
    RAISE EXCEPTION 'the owner rejects a priced variation' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
