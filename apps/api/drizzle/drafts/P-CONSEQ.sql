-- P-CONSEQ: variations, claims for extra time and deviations are numbered within their contract.
-- Needs P-CONNUM (the counter) and the variation tables, M13-4a among them: number it after those.
-- Rollback: recreate the three unique indexes on (tenant_id, project_id, ref), put "con_money_side"
-- of the counter back on the money side alone, and delete its VAR, EOT and DEV rows. Only possible
-- while no two contracts of a project hold the same number.
ALTER POLICY "con_money_side" ON "contract_number_counter" TO "pm_app" USING (case when "contract_number_counter"."series" in ('VAR', 'EOT', 'DEV') then true else exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) end) WITH CHECK (case when "contract_number_counter"."series" in ('VAR', 'EOT', 'DEV') then true else exists (select 1 from contract_party c where c.tenant_id = "contract_number_counter"."tenant_id" and c.contract_id = "contract_number_counter"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer', 'contractor')) and exists (select 1 from participants p where p.tenant_id = "contract_number_counter"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null) end);
--> statement-breakpoint
DROP INDEX "variations_ref_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "variations_ref_uq" ON "variations" USING btree ("tenant_id","contract_id","ref") WHERE "variations"."ref" is not null;
--> statement-breakpoint
DROP INDEX "eot_claims_ref_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "eot_claims_ref_uq" ON "eot_claims" USING btree ("tenant_id","contract_id","ref") WHERE "eot_claims"."ref" is not null;
--> statement-breakpoint
DROP INDEX "deviations_ref_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "deviations_ref_uq" ON "deviations" USING btree ("tenant_id","contract_id","ref") WHERE "deviations"."ref" is not null;
--> statement-breakpoint
-- A contract that already holds a number goes on from where the project's count stands, so no
-- number already given is given again. The migration role owns these tables and is held by their
-- row security too, so it is lifted for this one read and write. NO FORCE takes an exclusive lock
-- until the migration commits: no other session sees the tables without it.
ALTER TABLE "contract_number_counter" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_number_counter" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "variations" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "eot_claims" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "deviations" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO "contract_number_counter" ("tenant_id", "project_id", "contract_id", "series", "next_value")
SELECT held.tenant_id, held.project_id, held.contract_id, held.series, max(counter.next_value)
  FROM (
    SELECT tenant_id, project_id, contract_id, 'VAR' AS series FROM "variations" WHERE ref IS NOT NULL
    UNION
    SELECT tenant_id, project_id, contract_id, 'EOT' FROM "eot_claims" WHERE ref IS NOT NULL
    UNION
    SELECT tenant_id, project_id, contract_id, 'DEV' FROM "deviations" WHERE ref IS NOT NULL
  ) held
  JOIN "record_number_counter" counter
    ON counter.tenant_id = held.tenant_id AND counter.project_id = held.project_id
   AND counter.series = held.series
 GROUP BY held.tenant_id, held.project_id, held.contract_id, held.series
ON CONFLICT ("tenant_id", "contract_id", "series") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "contract_number_counter" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "record_number_counter" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "variations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "eot_claims" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "deviations" FORCE ROW LEVEL SECURITY;
