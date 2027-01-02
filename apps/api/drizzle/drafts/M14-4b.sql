-- The closing of a tender at its deadline (design tender.md 4.6 step 1): the last part of M14-3a,
-- named 4b because the draft names of 3 are taken. Restore: drop the function and the four policies,
-- then put the status constraint, the trigger function and "seal_lock" back as before.
ALTER TABLE "tender_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenders" DROP CONSTRAINT "tenders_status_valid";--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_status_valid" CHECK ("tenders"."status" in ('draft', 'issued', 'closed'));--> statement-breakpoint
ALTER POLICY "seal_lock" ON "tenders" TO "pm_seal" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."id" = nullif(current_setting('app.tender_id', true), '')::uuid) WITH CHECK ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."status" = 'closed');--> statement-breakpoint
CREATE POLICY "tender_due_for_tick" ON "tenders" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("tenders"."status" = 'issued' and "tenders"."bid_deadline" <= now());--> statement-breakpoint
CREATE POLICY "seal_lapse_read" ON "tender_invitations" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tender_invitations"."status" in ('invited', 'lapsed'));--> statement-breakpoint
CREATE POLICY "seal_lapse" ON "tender_invitations" AS PERMISSIVE FOR UPDATE TO "pm_seal" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tender_invitations"."status" = 'invited') WITH CHECK ("tender_invitations"."status" = 'lapsed');--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "status", "bid_deadline") ON "tenders" TO "pm_timer";--> statement-breakpoint
GRANT UPDATE ("status", "updated_at") ON "tenders" TO "pm_seal";--> statement-breakpoint
GRANT UPDATE ("status") ON "tender_invitations" TO "pm_seal";--> statement-breakpoint
-- An issued tender still does not change, except that the deadline closes it.
CREATE OR REPLACE FUNCTION public.tenders_issued_frozen() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_moving text[] := ARRAY['updated_at', 'updated_by', 'row_version'];
BEGIN
  IF current_user = 'pm_seal' AND OLD.status = 'issued' AND NEW.status = 'closed'
     AND clock_timestamp() >= OLD.bid_deadline THEN
    v_moving := v_moving || ARRAY['status'];
  END IF;
  IF OLD.status <> 'draft' AND to_jsonb(NEW) - v_moving IS DISTINCT FROM to_jsonb(OLD) - v_moving THEN
    RAISE EXCEPTION 'an issued tender does not change'
      USING ERRCODE = '23514', HINT = 'TENDER_NOT_DRAFT';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Closes the named tender of the transaction's project if its time has passed, by this database's
-- clock and under the tender's lock, and lapses the invitations nobody answered. Returns how many,
-- or NULL when there was nothing to close.
CREATE FUNCTION public.close_due_tender(p_tender_id uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  t record;
  v_lapsed integer := 0;
BEGIN
  PERFORM set_config('app.tender_id', p_tender_id::text, true);
  SELECT t0.status, t0.kind, t0.bid_deadline INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.project_id = v_project AND t0.id = p_tender_id
     FOR UPDATE;
  IF NOT FOUND OR t.status <> 'issued' OR clock_timestamp() < t.bid_deadline THEN
    RETURN NULL;
  END IF;
  UPDATE public.tenders SET status = 'closed', updated_at = clock_timestamp()
   WHERE tenant_id = v_tenant AND id = p_tender_id;
  -- A subcontract bid may still be entered after the deadline (design 5.3).
  IF t.kind <> 'subcontract' THEN
    UPDATE public.tender_invitations SET status = 'lapsed'
     WHERE tenant_id = v_tenant AND tender_id = p_tender_id AND status = 'invited';
    GET DIAGNOSTICS v_lapsed = ROW_COUNT;
  END IF;
  RETURN v_lapsed;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.close_due_tender(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.close_due_tender(uuid) TO "pm_app";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.close_due_tender(uuid) OWNER TO "pm_seal";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";
--> statement-breakpoint
-- Whether the company's own invitation to the tender of this transaction lapsed unanswered. The
-- bidder's policies hide such a tender; this lets the company hear "the deadline has passed", the
-- answer it got before the closing ran. It says nothing about any other company.
CREATE FUNCTION public.bidder_invitation_lapsed() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tender_invitations i
     WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND i.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND i.tender_id = nullif(current_setting('app.tender_id', true), '')::uuid
       AND i.bidder_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
       AND i.status = 'lapsed')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bidder_invitation_lapsed() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bidder_invitation_lapsed() TO "pm_bidder";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";--> statement-breakpoint
ALTER FUNCTION public.bidder_invitation_lapsed() OWNER TO "pm_seal";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";
