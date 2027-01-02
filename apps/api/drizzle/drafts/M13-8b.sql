-- Who reads a claim for extra time: a party of its contract, the client side and the consultants.
-- Another contractor of the project reads nothing of it, not even that it exists. The links to
-- variations read through the claim, so they follow. Needs M13-4a.
ALTER TABLE "eot_claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "eot_claim_readers" ON "eot_claims" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when exists (select 1 from contract_party c where c.tenant_id = "eot_claims"."tenant_id" and c.contract_id = "eot_claims"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) then true else exists (select 1 from participants p where p.tenant_id = "eot_claims"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.party_class in ('developer', 'consultant')) end);
