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
