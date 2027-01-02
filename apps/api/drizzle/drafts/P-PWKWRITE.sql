-- Who may remove a commitment, and what a party that reads the whole may change of the programme
-- (design docs/design/programme.md §5). Applies after P-PWK and P-PWKVIEW: number it after them.
-- The column is filled with the company of the commitment: a guess for rows written before it,
-- of which no installation has any.
-- Forward only. Rollback: DROP POLICY programme_recorder_insert and programme_recorder_delete ON
-- programme_commitment; ALTER TABLE programme_commitment DROP COLUMN recorded_by_org_id; restore
-- programme_guard_update from P-PWKVIEW.
ALTER TABLE "programme_commitment" ADD COLUMN "recorded_by_org_id" uuid;
--> statement-breakpoint
UPDATE "programme_commitment" SET "recorded_by_org_id" = "company_org_id";
--> statement-breakpoint
ALTER TABLE "programme_commitment" ALTER COLUMN "recorded_by_org_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "programme_commitment" ADD CONSTRAINT "programme_commitment_recorder_fk" FOREIGN KEY ("tenant_id","recorded_by_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "programme_recorder_insert" ON "programme_commitment" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("programme_commitment"."recorded_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "programme_recorder_delete" ON "programme_commitment" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (case when "programme_commitment"."recorded_by_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true when "programme_commitment"."company_org_id" <> nullif(current_setting('app.party_org_id', true), '')::uuid then true else (select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) end);
--> statement-breakpoint
-- The programme row: the owner; or, once the owner is no longer a main contractor, a change of the
-- owner alone to one that is, by that company, the developer, the PMC or the host. No other company
-- changes any column. Replaces the function of P-PWKVIEW; its trigger stays.
CREATE OR REPLACE FUNCTION programme_guard_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  company uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  party text[];
BEGIN
  IF NOT row_security_active(TG_RELID) OR company = OLD.owner_org_id THEN
    RETURN NEW;
  END IF;
  IF company IS NOT NULL AND NEW.owner_org_id <> OLD.owner_org_id
    AND (to_jsonb(NEW) - '{owner_org_id,row_version,updated_at}'::text[])
      = (to_jsonb(OLD) - '{owner_org_id,row_version,updated_at}'::text[]) THEN
    SELECT coalesce(array_agg(r.party_type), '{}') INTO party FROM participants r
    WHERE r.tenant_id = OLD.tenant_id AND r.project_id = OLD.project_id
      AND r.organisation_id = company AND r.status IN ('active', 'suspended') AND r.deleted_at IS NULL;
    IF (CASE
        WHEN company = NEW.owner_org_id THEN true
        WHEN party && ARRAY['developer', 'pmc'] THEN true
        ELSE EXISTS (SELECT 1 FROM organisations g WHERE g.id = company AND g.tenant_owned)
      END)
      AND (
        SELECT bool_or(r.organisation_id = NEW.owner_org_id)
          AND NOT bool_or(r.organisation_id = OLD.owner_org_id)
        FROM participants r
        WHERE r.tenant_id = OLD.tenant_id AND r.project_id = OLD.project_id
          AND r.party_type = 'main_contractor' AND r.access_mode = 'user'
          AND r.status IN ('active', 'suspended') AND r.deleted_at IS NULL
      ) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'the company may not change this programme' USING ERRCODE = 'insufficient_privilege';
END $$;
