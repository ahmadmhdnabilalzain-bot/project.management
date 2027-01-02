-- The own-company view of the programme (design docs/design/programme.md §5), held by row security:
-- restrictive policies beside tenant_project_scope. A transaction that names no company sees nothing,
-- and only the company that owns the programme writes its content.
-- Applies after P-PROG, P-PVER and P-PWK, whose tables it limits: number it after them.
-- Forward only. Rollback: DROP POLICY programme_company ON programme_activity,
-- programme_version_activity and programme_commitment; DROP POLICY programme_link_ends_seen ON
-- programme_link; DROP POLICY programme_owner_insert, programme_owner_update and programme_owner_delete
-- on programme_activity, programme_link, programme_version and programme_version_activity;
-- DROP POLICY programme_start ON programme and the three programme_calendar_ policies on calendar;
-- DROP TRIGGER programme_guard_update ON programme; DROP FUNCTION programme_guard_update;
-- ALTER TABLE programme_activity DROP COLUMN held_by_others;
ALTER TABLE "programme_activity" ADD COLUMN "held_by_others" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE POLICY "programme_company" ON "programme_activity" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "programme_activity"."responsible_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else (select case when exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) then true else exists (select 1 from participants r where r.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and r.project_id = nullif(current_setting('app.project_id', true), '')::uuid and r.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and r.party_type in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and r.status in ('active', 'suspended') and r.deleted_at is null) end) end);
--> statement-breakpoint
CREATE POLICY "programme_link_ends_seen" ON "programme_link" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from programme_activity a where a.tenant_id = programme_link.tenant_id and a.project_id = programme_link.project_id and a.id = programme_link.predecessor_id) and exists (select 1 from programme_activity a where a.tenant_id = programme_link.tenant_id and a.project_id = programme_link.project_id and a.id = programme_link.successor_id)) WITH CHECK (exists (select 1 from programme_activity a where a.tenant_id = programme_link.tenant_id and a.project_id = programme_link.project_id and a.id = programme_link.predecessor_id) and exists (select 1 from programme_activity a where a.tenant_id = programme_link.tenant_id and a.project_id = programme_link.project_id and a.id = programme_link.successor_id));
--> statement-breakpoint
CREATE POLICY "programme_company" ON "programme_version_activity" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (case when "programme_version_activity"."responsible_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else (select case when exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) then true else exists (select 1 from participants r where r.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and r.project_id = nullif(current_setting('app.project_id', true), '')::uuid and r.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and r.party_type in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and r.status in ('active', 'suspended') and r.deleted_at is null) end) end);
--> statement-breakpoint
CREATE POLICY "programme_company" ON "programme_commitment" AS RESTRICTIVE FOR ALL TO "pm_app" USING (case when "programme_commitment"."company_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else (select case when exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) then true else exists (select 1 from participants r where r.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and r.project_id = nullif(current_setting('app.project_id', true), '')::uuid and r.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and r.party_type in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and r.status in ('active', 'suspended') and r.deleted_at is null) end) end) WITH CHECK (case when "programme_commitment"."company_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid then true else (select case when exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid) then true else exists (select 1 from participants r where r.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and r.project_id = nullif(current_setting('app.project_id', true), '')::uuid and r.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and r.party_type in ('developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant', 'design_subconsultant', 'supervision_consultant') and r.status in ('active', 'suspended') and r.deleted_at is null) end) end);
--> statement-breakpoint
CREATE POLICY "programme_owner_insert" ON "programme_activity" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_update" ON "programme_activity" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid))) WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_delete" ON "programme_activity" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_insert" ON "programme_link" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_update" ON "programme_link" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid))) WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_delete" ON "programme_link" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_insert" ON "programme_version" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_update" ON "programme_version" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid))) WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_delete" ON "programme_version" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_insert" ON "programme_version_activity" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_update" ON "programme_version_activity" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid))) WITH CHECK ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_owner_delete" ON "programme_version_activity" AS RESTRICTIVE FOR DELETE TO "pm_app" USING ((select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)));
--> statement-breakpoint
CREATE POLICY "programme_start" ON "programme" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("programme"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants r where r.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and r.project_id = nullif(current_setting('app.project_id', true), '')::uuid and r.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and r.party_type = 'main_contractor' and r.access_mode = 'user' and r.status in ('active', 'suspended') and r.deleted_at is null));
--> statement-breakpoint
CREATE POLICY "programme_calendar_insert" ON "calendar" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (case when "calendar"."kind" = 'schedule' then (select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) else true end);
--> statement-breakpoint
CREATE POLICY "programme_calendar_update" ON "calendar" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (case when "calendar"."kind" = 'schedule' then (select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) else true end) WITH CHECK (case when "calendar"."kind" = 'schedule' then (select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) else true end);
--> statement-breakpoint
CREATE POLICY "programme_calendar_delete" ON "calendar" AS RESTRICTIVE FOR DELETE TO "pm_app" USING (case when "calendar"."kind" = 'schedule' then (select exists (select 1 from programme o where o.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and o.project_id = nullif(current_setting('app.project_id', true), '')::uuid and o.owner_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) else true end);
--> statement-breakpoint
-- The programme row itself. A trigger, not a restrictive update policy: a policy's USING also hides the
-- row from SELECT ... FOR SHARE and FOR UPDATE, which every company takes to read and to commit.
-- Allowed: the owner; a party that reads the whole, which never changes the owner this way; and,
-- once the owner is no longer a main contractor, a change of the owner alone to one that is, made by
-- that company, the client side or the host. Roles that row security does not apply to pass.
CREATE FUNCTION programme_guard_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  company uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  party text[];
BEGIN
  IF NOT row_security_active(TG_RELID) OR company = OLD.owner_org_id THEN
    RETURN NEW;
  END IF;
  IF company IS NOT NULL THEN
    SELECT coalesce(array_agg(r.party_type), '{}') INTO party FROM participants r
    WHERE r.tenant_id = OLD.tenant_id AND r.project_id = OLD.project_id
      AND r.organisation_id = company AND r.status IN ('active', 'suspended') AND r.deleted_at IS NULL;
    IF NEW.owner_org_id = OLD.owner_org_id THEN
      IF party && ARRAY['developer', 'pmc', 'cost_consultant', 'lead_consultant', 'mep_consultant',
          'design_subconsultant', 'supervision_consultant'] THEN
        RETURN NEW;
      END IF;
    ELSIF (to_jsonb(NEW) - '{owner_org_id,row_version,updated_at}'::text[])
        = (to_jsonb(OLD) - '{owner_org_id,row_version,updated_at}'::text[])
      AND (CASE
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
--> statement-breakpoint
CREATE TRIGGER "programme_guard_update" BEFORE UPDATE ON "programme"
  FOR EACH ROW EXECUTE FUNCTION programme_guard_update();
