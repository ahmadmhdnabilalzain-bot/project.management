-- M14-3a, part 2 (docs/design/tender.md 4.5): the sealed bid. Needs M14-2a and the role pm_seal.
-- Two tables a bidder reads only its own rows of, the application reads nothing of, and two
-- functions that are the only writers. Additive. Rollback: drop the two functions and the two
-- tables, drop the seal_* policies and revoke the grants to pm_seal.
CREATE TABLE "bids" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"serial_no" integer,
	"ref" text,
	"submitted_at" timestamp (3) with time zone,
	"withdrawn_at" timestamp (3) with time zone,
	"envelope_receipt_sha256" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bids_bidder_uq" UNIQUE("tenant_id","tender_id","bidder_org_id"),
	CONSTRAINT "bids_serial_uq" UNIQUE("tenant_id","tender_id","serial_no"),
	CONSTRAINT "bids_ref_uq" UNIQUE("tenant_id","tender_id","ref"),
	CONSTRAINT "bids_owner_uq" UNIQUE("tenant_id","tender_id","id","bidder_org_id"),
	CONSTRAINT "bids_status_valid" CHECK ("bids"."status" in ('draft', 'submitted', 'withdrawn', 'opened'))
);
--> statement-breakpoint
CREATE TABLE "bid_envelopes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"bidder_org_id" uuid NOT NULL,
	"bid_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version_no" integer NOT NULL,
	"issue_no" integer NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"wrapped_dek" "bytea" NOT NULL,
	"wrapping_key_id" text NOT NULL,
	"ciphertext_sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_envelopes_version_uq" UNIQUE("tenant_id","bid_id","kind","version_no"),
	CONSTRAINT "bid_envelopes_kind_valid" CHECK ("bid_envelopes"."kind" in ('technical', 'commercial')),
	CONSTRAINT "bid_envelopes_state_valid" CHECK ("bid_envelopes"."state" in ('draft', 'submitted', 'withdrawn', 'opened'))
);
--> statement-breakpoint
ALTER TABLE "bids" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bids" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bid_envelopes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bid_envelopes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_bidder_fk" FOREIGN KEY ("tenant_id","bidder_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bid_envelopes" ADD CONSTRAINT "bid_envelopes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bid_envelopes" ADD CONSTRAINT "bid_envelopes_bid_fk" FOREIGN KEY ("tenant_id","tender_id","bid_id","bidder_org_id") REFERENCES "public"."bids"("tenant_id","tender_id","id","bidder_org_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bid_envelopes" ADD CONSTRAINT "bid_envelopes_tender_fk" FOREIGN KEY ("tenant_id","project_id","tender_id") REFERENCES "public"."tenders"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bid_envelopes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bid_envelopes" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bid_envelopes"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bid_envelopes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bid_envelopes"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bid_envelopes" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bid_envelopes"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "bid_envelopes" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "bid_envelopes"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "bid_envelopes"."bidder_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from tenders t where t.tenant_id = "bid_envelopes"."tenant_id" and t.id = "bid_envelopes"."tender_id"));
--> statement-breakpoint
CREATE POLICY "definer_read" ON "bid_envelopes" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bid_envelopes" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_write" ON "bid_envelopes" AS PERMISSIVE FOR UPDATE TO "pm_seal" USING ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid) WITH CHECK ("bid_envelopes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bid_envelopes"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "bids" AS PERMISSIVE FOR ALL TO "pm_app" USING ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tender_membership" ON "bids" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (is_tender_member("bids"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_insert" ON "bids" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (is_tender_member("bids"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "tender_membership_delete" ON "bids" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (is_tender_member("bids"."tender_id") and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "bids" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "bids"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "bids"."bidder_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from tenders t where t.tenant_id = "bids"."tenant_id" and t.id = "bids"."tender_id"));
--> statement-breakpoint
CREATE POLICY "definer_read" ON "bids" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_insert" ON "bids" AS PERMISSIVE FOR INSERT TO "pm_seal" WITH CHECK ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_write" ON "bids" AS PERMISSIVE FOR UPDATE TO "pm_seal" USING ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid) WITH CHECK ("bids"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "bids"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "seal_read" ON "tenders" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "seal_lock" ON "tenders" AS PERMISSIVE FOR UPDATE TO "pm_seal" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."id" = nullif(current_setting('app.tender_id', true), '')::uuid) WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY "seal_read" ON "tender_invitations" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tender_invitations"."bidder_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "seal_read" ON "tender_issues" AS PERMISSIVE FOR SELECT TO "pm_seal" USING ("tender_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issues"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid);
--> statement-breakpoint
-- The application holds no grant at all on the two tables: until the opening nobody on the host side
-- reads a bid, counts bids or learns who bid. The opening grants what it needs.
GRANT SELECT ON "bid_envelopes" TO "pm_bidder";
--> statement-breakpoint
-- Every column but "serial_no", which would tell a bidder that others submitted before it.
GRANT SELECT ("id", "tenant_id", "project_id", "tender_id", "bidder_org_id", "status", "ref",
  "submitted_at", "withdrawn_at", "envelope_receipt_sha256", "created_at") ON "bids" TO "pm_bidder";
--> statement-breakpoint
GRANT SELECT, INSERT ON "bids", "bid_envelopes" TO "pm_seal";
--> statement-breakpoint
GRANT UPDATE ("status", "serial_no", "ref", "submitted_at", "withdrawn_at", "envelope_receipt_sha256") ON "bids" TO "pm_seal";
--> statement-breakpoint
GRANT UPDATE ("state") ON "bid_envelopes" TO "pm_seal";
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "kind", "ref", "status", "bid_deadline") ON "tenders" TO "pm_seal";
--> statement-breakpoint
-- `FOR UPDATE` needs an UPDATE privilege; the policy's WITH CHECK is false, so nothing changes.
GRANT UPDATE ("row_version") ON "tenders" TO "pm_seal";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "tender_id", "bidder_org_id", "status") ON "tender_invitations" TO "pm_seal";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "tender_id", "issue_no") ON "tender_issues" TO "pm_seal";
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_seal";
--> statement-breakpoint
-- Writes one version of a bid, as a draft or as the submission (design 4.5). The envelopes arrive
-- already encrypted. It takes the tender's row lock, and only then reads the clock: a request that
-- waited for the lock past the deadline is late. Tenant, tender and company come from the
-- transaction. The caller names the bid, the version and the issue it encrypted for (all three are
-- bound into the ciphertext), and any of them having moved is answered "stale".
CREATE FUNCTION public.seal_bid(
  p_action text, p_bid_id uuid, p_version_no integer, p_issue_no integer,
  p_technical bytea, p_technical_dek bytea, p_commercial bytea, p_commercial_dek bytea,
  p_wrapping_key_id text)
  RETURNS TABLE (outcome text, bid_id uuid, bid_status text, ref text,
                 receipt text, submitted_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_tender uuid := nullif(current_setting('app.tender_id', true), '')::uuid;
  v_org uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  t record;
  mine record;
  v_invitation text;
  v_issue integer;
  v_version integer;
  v_state text := CASE p_action WHEN 'submit' THEN 'submitted' ELSE 'draft' END;
  v_technical_sha text := encode(sha256(p_technical), 'hex');
  v_commercial_sha text := encode(sha256(p_commercial), 'hex');
BEGIN
  IF p_action NOT IN ('save_draft', 'submit') THEN
    RAISE EXCEPTION 'unknown action' USING ERRCODE = '22023';
  END IF;
  SELECT t0.project_id, t0.ref, t0.status, t0.kind, t0.bid_deadline INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.id = v_tender
     FOR UPDATE;
  IF NOT FOUND OR t.kind = 'subcontract' OR t.status NOT IN ('issued', 'closed') THEN RETURN; END IF;
  SELECT i.status INTO v_invitation FROM public.tender_invitations i
   WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender AND i.bidder_org_id = v_org;
  IF NOT FOUND OR v_invitation NOT IN ('invited', 'acknowledged') THEN RETURN; END IF;
  -- Closed stays late, whatever the clock says now: a clock put right must not reopen bidding.
  IF t.status = 'closed' OR clock_timestamp() >= t.bid_deadline THEN
    RETURN QUERY SELECT 'late', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  IF p_action = 'submit' AND v_invitation <> 'acknowledged' THEN
    RETURN QUERY SELECT 'not_eligible', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT b.id, b.status INTO mine FROM public.bids b
   WHERE b.tenant_id = v_tenant AND b.tender_id = v_tender AND b.bidder_org_id = v_org;
  SELECT coalesce(max(i.issue_no), 0) INTO v_issue FROM public.tender_issues i
   WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender;
  SELECT coalesce(max(e.version_no), 0) INTO v_version FROM public.bid_envelopes e
   WHERE e.tenant_id = v_tenant AND e.bid_id = mine.id;
  IF (mine.id IS NOT NULL AND mine.id <> p_bid_id)
     OR p_version_no <> v_version + 1 OR p_issue_no <> v_issue THEN
    RETURN QUERY SELECT 'stale', NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF mine.id IS NULL THEN
    INSERT INTO public.bids (id, tenant_id, project_id, tender_id, bidder_org_id)
    VALUES (p_bid_id, v_tenant, t.project_id, v_tender, v_org);
  END IF;
  INSERT INTO public.bid_envelopes (tenant_id, project_id, tender_id, bid_id, bidder_org_id, kind,
    version_no, issue_no, ciphertext, wrapped_dek, wrapping_key_id, ciphertext_sha256, size_bytes, state)
  VALUES
    (v_tenant, t.project_id, v_tender, p_bid_id, v_org, 'technical', p_version_no, p_issue_no,
     p_technical, p_technical_dek, p_wrapping_key_id, v_technical_sha, octet_length(p_technical), v_state),
    (v_tenant, t.project_id, v_tender, p_bid_id, v_org, 'commercial', p_version_no, p_issue_no,
     p_commercial, p_commercial_dek, p_wrapping_key_id, v_commercial_sha, octet_length(p_commercial), v_state);

  IF p_action = 'submit' THEN
    -- The serial is the order of receipt, given once; the lock makes it free of gaps. The bidder
    -- never reads it: it would say how many companies submitted before. Its reference is random.
    UPDATE public.bids b
       SET status = 'submitted',
           serial_no = coalesce(b.serial_no, next.n),
           ref = coalesce(b.ref, 'BID-' || t.ref || '-' || upper(left(gen_random_uuid()::text, 8))),
           submitted_at = clock_timestamp(),
           withdrawn_at = NULL,
           -- In kind order: commercial, technical.
           envelope_receipt_sha256 =
             encode(sha256(convert_to(v_commercial_sha || v_technical_sha, 'UTF8')), 'hex')
      FROM (SELECT coalesce(max(o.serial_no), 0) + 1 AS n FROM public.bids o
             WHERE o.tenant_id = v_tenant AND o.tender_id = v_tender) next
     WHERE b.tenant_id = v_tenant AND b.id = p_bid_id;
  END IF;

  RETURN QUERY
    SELECT 'sealed', b.id, b.status, b.ref, b.envelope_receipt_sha256, b.submitted_at
      FROM public.bids b WHERE b.tenant_id = v_tenant AND b.id = p_bid_id;
END
$$;
--> statement-breakpoint
-- Withdraws the company's submitted bid before the deadline, under the same lock and clock.
CREATE FUNCTION public.withdraw_bid()
  RETURNS TABLE (outcome text, bid_id uuid, ref text, withdrawn_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_tender uuid := nullif(current_setting('app.tender_id', true), '')::uuid;
  v_org uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  t record;
  mine record;
BEGIN
  SELECT t0.status, t0.kind, t0.bid_deadline INTO t
    FROM public.tenders t0
   WHERE t0.tenant_id = v_tenant AND t0.id = v_tender
     FOR UPDATE;
  IF NOT FOUND OR t.kind = 'subcontract' OR t.status NOT IN ('issued', 'closed') THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tender_invitations i
                  WHERE i.tenant_id = v_tenant AND i.tender_id = v_tender AND i.bidder_org_id = v_org
                    AND i.status IN ('invited', 'acknowledged')) THEN RETURN; END IF;
  -- Closed stays late, whatever the clock says now: a clock put right must not reopen bidding.
  IF t.status = 'closed' OR clock_timestamp() >= t.bid_deadline THEN
    RETURN QUERY SELECT 'late', NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  SELECT b.id, b.status INTO mine FROM public.bids b
   WHERE b.tenant_id = v_tenant AND b.tender_id = v_tender AND b.bidder_org_id = v_org;
  IF mine.id IS NULL OR mine.status <> 'submitted' THEN
    RETURN QUERY SELECT 'not_submitted', NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  UPDATE public.bid_envelopes e SET state = 'withdrawn'
   WHERE e.tenant_id = v_tenant AND e.bid_id = mine.id AND e.state = 'submitted';
  UPDATE public.bids b
     SET status = 'withdrawn', withdrawn_at = clock_timestamp(), envelope_receipt_sha256 = NULL
   WHERE b.tenant_id = v_tenant AND b.id = mine.id;
  RETURN QUERY
    SELECT 'withdrawn', b.id, b.ref, b.withdrawn_at
      FROM public.bids b WHERE b.tenant_id = v_tenant AND b.id = mine.id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.seal_bid(text, uuid, integer, integer, bytea, bytea, bytea, bytea, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.seal_bid(text, uuid, integer, integer, bytea, bytea, bytea, bytea, text) TO "pm_bidder";
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.withdraw_bid() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.withdraw_bid() TO "pm_bidder";
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_seal";
--> statement-breakpoint
ALTER FUNCTION public.seal_bid(text, uuid, integer, integer, bytea, bytea, bytea, bytea, text) OWNER TO "pm_seal";
--> statement-breakpoint
ALTER FUNCTION public.withdraw_bid() OWNER TO "pm_seal";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_seal";
