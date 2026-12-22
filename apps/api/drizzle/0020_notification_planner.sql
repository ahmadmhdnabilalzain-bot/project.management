-- Who holds an open step (ADR-0015 slice 2, P-NTF1). The notification planner binds only the
-- tenant and project of the event it received, and work items are private to each assignee's
-- organisation, so it asks this function (RULINGS §3, R10): it takes the step id alone, reads
-- tenant and project from the transaction's settings, returns ids only, and returns no row when a
-- setting is missing. Only WSH and GRT steps: the engine emits no event for a CON instance.
-- Prerequisite: `work_item`, pm_workflow_definer and its SELECT on the table (0011).
-- Rollback: DROP FUNCTION "workflow_step_assignees"(uuid). Nothing stores anything from it.

CREATE FUNCTION "workflow_step_assignees"(p_step_id uuid)
  RETURNS TABLE (user_id uuid, organisation_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT w.owner_user_id, w.owner_org_id
    FROM public.work_item w
   WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
     AND w.step_id = p_step_id
     AND w.status = 'open'
   ORDER BY w.owner_user_id
$$;--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_step_assignees"(uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_step_assignees"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_step_assignees"(uuid) TO "pm_app";

--> statement-breakpoint
-- A person reads only their own preferences and settings (ADR-0015 D8). The planner, which binds
-- no person, asks `notification_muted_recipients` instead: it takes the named ids, reads the tenant
-- from the transaction's setting, and answers only which of them muted that class on that channel,
-- never quiet hours or time zone. It returns no row when the tenant is missing or a person is bound.
-- Prerequisite: the P-NTF1 tables, and the role pm_notification_definer (the database's init
-- script). Rollback: DROP FUNCTION "notification_muted_recipients"(uuid[], text, text); DROP
-- POLICY "recipient_only" ON "notification_preference" and ON "notification_user_settings";
-- POLICY "definer_read" ON "notification_preference"; REVOKE SELECT ON "notification_preference"
-- FROM "pm_notification_definer".

-- The ALTERs change nothing (row security is already on). They name the tables whose policies
-- change here, so the snapshot check knows this draft describes them (RULINGS §11).
ALTER TABLE "notification_preference" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_user_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "recipient_only" ON "notification_preference" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ('user:' || "notification_preference"."user_id"::text = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')));--> statement-breakpoint
CREATE POLICY "recipient_only" ON "notification_user_settings" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ('user:' || "notification_user_settings"."user_id"::text = any(string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')));--> statement-breakpoint
CREATE POLICY "definer_read" ON "notification_preference" AS PERMISSIVE FOR SELECT TO "pm_notification_definer" USING ("notification_preference"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "user_id", "class", "channel", "enabled")
  ON "notification_preference" TO "pm_notification_definer";--> statement-breakpoint
CREATE FUNCTION "notification_muted_recipients"(p_user_ids uuid[], p_class text, p_channel text)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF cardinality(p_user_ids) > 1000 THEN
    RAISE EXCEPTION 'notification_muted_recipients takes at most 1000 ids'
      USING ERRCODE = 'program_limit_exceeded';
  END IF;
  IF nullif(current_setting('app.principal_keys', true), '') IS NOT NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT p.user_id
      FROM public.notification_preference p
     WHERE p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
       AND p.user_id = ANY (p_user_ids)
       AND p.class = p_class
       AND p.channel = p_channel
       AND NOT p.enabled;
END
$$;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_notification_definer";--> statement-breakpoint
ALTER FUNCTION "notification_muted_recipients"(uuid[], text, text) OWNER TO "pm_notification_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_notification_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "notification_muted_recipients"(uuid[], text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "notification_muted_recipients"(uuid[], text, text) TO "pm_app";
