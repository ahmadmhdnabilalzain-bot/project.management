-- M14-2a, part 2 (docs/design/tender.md 4.2): what an invited company reads, as the role pm_bidder.
-- Needs M14-2a. The grants below are the whole list of what a bidder reaches in this database:
-- named columns of five tender tables, its own invitation only, and never who else was invited.
-- Additive. Rollback: drop the policies and revoke the grants.
-- A draft names each table it changes with ALTER TABLE (RULINGS §11); all five already had it on.
ALTER TABLE "tenders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_boq_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_criteria" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tender_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Asked by the policy of a bidder's invitation. SECURITY DEFINER because the policy of "tenders"
-- reads invitations, so a plain subquery back would recurse. Tenant and project come from the
-- transaction; the answer is yes or no about one tender.
CREATE FUNCTION public.tender_open_to_bidders(p_tender_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenders t
     WHERE t.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND t.project_id = nullif(current_setting('app.project_id', true), '')::uuid
       AND t.id = p_tender_id AND t.status IN ('issued', 'closed') AND t.kind <> 'subcontract');
$$;
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tenders" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and exists (select 1 from tender_invitations i where i.tenant_id = "tenders"."tenant_id" and i.tender_id = "tenders"."id"));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tender_invitations" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tender_invitations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tender_invitations"."bidder_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "tender_invitations"."status" in ('invited', 'acknowledged') and tender_open_to_bidders("tender_invitations"."tender_id"));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tender_issues" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tender_issues"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_issues"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tender_issues"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and exists (select 1 from tenders t where t.tenant_id = "tender_issues"."tenant_id" and t.id = "tender_issues"."tender_id"));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tender_criteria" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tender_criteria"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_criteria"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tender_criteria"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and exists (select 1 from tenders t where t.tenant_id = "tender_criteria"."tenant_id" and t.id = "tender_criteria"."tender_id"));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tender_boq_items" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tender_boq_items"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_boq_items"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tender_boq_items"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and exists (select 1 from tenders t where t.tenant_id = "tender_boq_items"."tenant_id" and t.id = "tender_boq_items"."tender_id"));
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "kind", "ref", "title_en", "title_ar", "scope_label",
  "status", "issued_at", "envelope_mode", "evaluation_method", "weight_technical_pct",
  "weight_commercial_pct", "clarification_deadline", "bid_deadline", "bid_validity_days",
  "bid_security_required", "bid_security_pct", "bid_security_validity_days",
  "acknowledgement_required", "contract_form") ON "tenders" TO "pm_bidder";
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "tender_id", "bidder_org_id", "status", "invited_at")
  ON "tender_invitations" TO "pm_bidder";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "tender_id", "issue_no", "issued_at") ON "tender_issues" TO "pm_bidder";
--> statement-breakpoint
GRANT SELECT ON "tender_criteria", "tender_boq_items" TO "pm_bidder";
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_bidder";
--> statement-breakpoint
CREATE POLICY "definer_read" ON "tenders" AS PERMISSIVE FOR SELECT TO "pm_tender_party" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_read" ON "tender_invitations" AS PERMISSIVE FOR SELECT TO "pm_tender_party" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "kind", "ref", "title_en", "title_ar", "status",
  "bid_deadline") ON "tenders" TO "pm_tender_party";
--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "project_id", "tender_id", "bidder_org_id", "status")
  ON "tender_invitations" TO "pm_tender_party";
--> statement-breakpoint
-- The tenders a company is invited to, across the projects of the tenant. Tenant and company come
-- from the transaction, never from an argument.
CREATE FUNCTION public.bidder_invitations()
  RETURNS TABLE (invitation_id uuid, tender_id uuid, project_id uuid, ref text, title_en text,
                 title_ar text, bid_deadline timestamptz, status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, t.id, t.project_id, t.ref, t.title_en, t.title_ar, t.bid_deadline, i.status
    FROM public.tender_invitations i
    JOIN public.tenders t ON t.tenant_id = i.tenant_id AND t.id = i.tender_id
   WHERE i.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND i.bidder_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid
     AND i.status IN ('invited', 'acknowledged')
     AND t.status IN ('issued', 'closed') AND t.kind <> 'subcontract'
   ORDER BY t.bid_deadline, t.id
   LIMIT 200;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_open_to_bidders(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bidder_invitations() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tender_open_to_bidders(uuid) TO "pm_bidder";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bidder_invitations() TO "pm_app";
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_tender_party";
--> statement-breakpoint
ALTER FUNCTION public.tender_open_to_bidders(uuid) OWNER TO "pm_tender_party";
--> statement-breakpoint
ALTER FUNCTION public.bidder_invitations() OWNER TO "pm_tender_party";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_tender_party";
