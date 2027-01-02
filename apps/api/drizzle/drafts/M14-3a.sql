-- M14-3a, part 1: before it bids, an invited company acknowledges or declines its invitation (design tender.md 5.3).
-- Rollback: drop the function, the policy `definer_write`, the two grants and the column.
ALTER TABLE "tender_invitations" ADD COLUMN "responded_at" timestamp (3) with time zone;
--> statement-breakpoint
CREATE POLICY "definer_write" ON "tender_invitations" AS PERMISSIVE FOR UPDATE TO "pm_tender_party" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT ("responded_at"), UPDATE ("status", "responded_at") ON "tender_invitations" TO "pm_tender_party";
--> statement-breakpoint
-- The one write a bidder's role can cause so far. Tenant, project, tender and company come from the
-- transaction. No row: nothing here is the caller's to answer. `outcome` says what happened:
-- 'answered', 'unchanged' (the same answer again), 'already' (the other answer stands) or 'late'.
CREATE FUNCTION public.answer_bidder_invitation(p_answer text)
  RETURNS TABLE (invitation_id uuid, answer text, answered_at timestamptz, outcome text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  mine record;
  at timestamptz;
BEGIN
  IF p_answer NOT IN ('acknowledged', 'declined') THEN
    RAISE EXCEPTION 'an invitation is acknowledged or declined' USING ERRCODE = '22023';
  END IF;
  SELECT i.id, i.status, i.responded_at, t.bid_deadline
    INTO mine
    FROM public.tender_invitations i
    JOIN public.tenders t ON t.tenant_id = i.tenant_id AND t.id = i.tender_id
   WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND i.project_id = nullif(current_setting('app.project_id', true), '')::uuid
     AND i.tender_id = nullif(current_setting('app.tender_id', true), '')::uuid
     AND i.bidder_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
     -- A company that declined is told so again; it reaches nothing else of the tender.
     AND (i.status IN ('invited', 'acknowledged') OR (i.status = 'declined' AND p_answer = 'declined'))
     AND public.tender_open_to_bidders(i.tender_id)
     FOR UPDATE OF i;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF mine.status <> 'invited' THEN
    RETURN QUERY SELECT mine.id, mine.status, mine.responded_at,
      CASE WHEN mine.status = p_answer THEN 'unchanged' ELSE 'already' END;
    RETURN;
  END IF;
  -- The database clock, read with the row held.
  at := clock_timestamp();
  IF at >= mine.bid_deadline THEN
    RETURN QUERY SELECT mine.id, mine.status, mine.responded_at, 'late'::text;
    RETURN;
  END IF;
  UPDATE public.tender_invitations SET status = p_answer, responded_at = at WHERE id = mine.id;
  RETURN QUERY SELECT mine.id, p_answer, at::timestamptz(3), 'answered'::text;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.answer_bidder_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.answer_bidder_invitation(text) TO "pm_bidder";
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_tender_party";
--> statement-breakpoint
ALTER FUNCTION public.answer_bidder_invitation(text) OWNER TO "pm_tender_party";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_tender_party";
