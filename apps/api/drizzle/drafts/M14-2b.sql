-- M14-2a, part 2 (docs/design/tender.md 4.2): what an invited company reads, as the role pm_bidder.
-- Needs M14-2a. The grants below are the whole list of what a bidder reaches in this database:
-- named columns of five tender tables, its own invitation only, and never who else was invited.
-- Additive. Rollback: drop the policies and revoke the grants.
CREATE POLICY "bidder_scope" ON "tenders" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tenders"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tenders"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tenders"."id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tenders"."status" = 'issued' and "tenders"."kind" <> 'subcontract' and exists (select 1 from tender_invitations i where i.tenant_id = "tenders"."tenant_id" and i.tender_id = "tenders"."id" and i.bidder_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid and i.status in ('invited', 'acknowledged')));
--> statement-breakpoint
CREATE POLICY "bidder_scope" ON "tender_invitations" AS PERMISSIVE FOR SELECT TO "pm_bidder" USING ("tender_invitations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "tender_invitations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid and "tender_invitations"."tender_id" = nullif(current_setting('app.tender_id', true), '')::uuid and "tender_invitations"."bidder_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "tender_invitations"."status" in ('invited', 'acknowledged'));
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
