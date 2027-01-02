-- Who reads a deviation: a party of its contract, the client side, the consultants and whoever
-- raised it. Another contractor of the project reads nothing of it, not even that it exists. The
-- cost row reads through the register, so it follows.
ALTER TABLE "deviations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "deviation_readers" ON "deviations" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "deviations"."raised_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else case when exists (select 1 from contract_party c where c.tenant_id = "deviations"."tenant_id" and c.contract_id = "deviations"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) then true else exists (select 1 from participants p where p.tenant_id = "deviations"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.party_class in ('developer', 'consultant')) end end);
