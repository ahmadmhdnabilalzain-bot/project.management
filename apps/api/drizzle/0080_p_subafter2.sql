-- P-SUBAFTER2: when a submittal was withdrawn, kept on the record that every holder reads. A company
-- that was given only an older revision learns that the submittal is withdrawn, and nothing of the
-- revisions it was never given. Records withdrawn before this column keep their revision's state.
-- Restore: ALTER TABLE "submittals" DROP COLUMN "withdrawn_at";
ALTER TABLE "submittals" ADD COLUMN "withdrawn_at" timestamp with time zone;
--> statement-breakpoint
-- Who held a step that a withdrawal closed, for the notification planner (RULINGS §3, R10), like
-- `workflow_step_assignees`: it takes the step id alone, reads tenant and project from the
-- transaction's settings and returns ids only. Of a step's cancelled items it takes those closed
-- last, so a person reassigned off the step earlier is not told, and it leaves out whoever has been
-- given newer work on the same record since.
-- Restore: DROP FUNCTION "workflow_withdrawn_step_assignees"(uuid).
CREATE FUNCTION "workflow_withdrawn_step_assignees"(p_step_id uuid)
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
     AND w.status = 'cancelled'
     AND w.closed_at = (
       SELECT max(last.closed_at) FROM public.work_item last
        WHERE last.tenant_id = w.tenant_id AND last.step_id = w.step_id
          AND last.status = 'cancelled')
     AND NOT EXISTS (
       SELECT 1 FROM public.work_item newer
        WHERE newer.tenant_id = w.tenant_id AND newer.project_id = w.project_id
          AND newer.record_type = w.record_type AND newer.record_id = w.record_id
          AND newer.owner_user_id = w.owner_user_id AND newer.created_at > w.closed_at)
   ORDER BY w.owner_user_id
$$;--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_withdrawn_step_assignees"(uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_withdrawn_step_assignees"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_withdrawn_step_assignees"(uuid) TO "pm_app";
