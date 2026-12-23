-- The edit of an open blocker (design blocker-register.md section 4): its words, its impact and its
-- place. Parties, dates and the reason stay as raised.
GRANT UPDATE ("title_en", "title_ar", "description", "lang", "impact_level", "crew_idle_count", "estimated_delay_days", "location_id") ON "blockers" TO pm_app;
--> statement-breakpoint
-- Closed for good once the holding company has acknowledged, also after a reassignment cleared the
-- acknowledgement: what a company accepted is never rewritten. The history row is the memory.
CREATE FUNCTION "blockers_refuse_late_edit"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'open' OR OLD.acknowledged_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.blocker_updates u
     WHERE u.tenant_id = OLD.tenant_id AND u.project_id = OLD.project_id
       AND u.blocker_id = OLD.id AND u.kind = 'acknowledged'
  ) THEN
    RAISE EXCEPTION 'blocker % can no longer be edited', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "blockers_late_edit" BEFORE UPDATE ON "blockers" FOR EACH ROW
WHEN (
  (OLD.title_en, OLD.title_ar, OLD.description, OLD.lang, OLD.impact_level, OLD.crew_idle_count,
   OLD.estimated_delay_days, OLD.location_id)
  IS DISTINCT FROM
  (NEW.title_en, NEW.title_ar, NEW.description, NEW.lang, NEW.impact_level, NEW.crew_idle_count,
   NEW.estimated_delay_days, NEW.location_id)
)
EXECUTE FUNCTION "blockers_refuse_late_edit"();
