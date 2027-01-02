-- Who reads a variation: a party of its contract, the client side and the consultants. Another
-- contractor of the project reads nothing of it, not even that it exists. The price tables read
-- through the register, so they follow.
ALTER TABLE "variations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "variation_readers" ON "variations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when exists (select 1 from contract_party c where c.tenant_id = "variations"."tenant_id" and c.contract_id = "variations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) then true else exists (select 1 from participants p where p.tenant_id = "variations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.party_class in ('developer', 'consultant')) end);
