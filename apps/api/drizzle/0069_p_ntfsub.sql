-- Who submitted a workflow instance, for the notification planner (ADR-0015): the sender of a
-- returned or closed record is told. The planner binds only the tenant and project of its event,
-- and a GRT instance is readable only by organisations holding a grant, so it asks this function
-- (RULINGS §3, R10), like `workflow_step_assignees`: it takes the instance id alone, reads tenant
-- and project from the transaction's settings, returns ids only, and returns no row when a setting
-- is missing. WSH and GRT only: the engine emits no event for a CON instance.
-- Prerequisite: pm_workflow_definer and its USAGE on the schema (0011).
-- Rollback: DROP FUNCTION "workflow_instance_submitters"(uuid); DROP POLICY
-- "submitter_definer_read" ON "workflow_instance" and ON "grt_workflow_instance"; REVOKE SELECT ON
-- both FROM "pm_workflow_definer". Nothing stores anything from it.

-- The ALTERs change nothing (row security is already on). They name the tables whose policies
-- change here, so the snapshot check knows this draft describes them (RULINGS §11).
ALTER TABLE "workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "submitter_definer_read" ON "workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "submitter_definer_read" ON "grt_workflow_instance" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("grt_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "submitter_organisation_id", "submitter_ids")
  ON "workflow_instance", "grt_workflow_instance" TO "pm_workflow_definer";--> statement-breakpoint
CREATE FUNCTION "workflow_instance_submitters"(p_instance_id uuid)
  RETURNS TABLE (user_id uuid, organisation_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s.submitter::uuid, i.submitter_organisation_id
    FROM (
      SELECT w.submitter_ids, w.submitter_organisation_id
        FROM public.workflow_instance w
       WHERE w.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         AND w.project_id = nullif(current_setting('app.project_id', true), '')::uuid
         AND w.id = p_instance_id
      UNION ALL
      SELECT g.submitter_ids, g.submitter_organisation_id
        FROM public.grt_workflow_instance g
       WHERE g.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
         AND g.project_id = nullif(current_setting('app.project_id', true), '')::uuid
         AND g.id = p_instance_id
    ) i
   CROSS JOIN LATERAL pg_catalog.jsonb_array_elements_text(i.submitter_ids) AS s(submitter)
   ORDER BY 1
$$;--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_instance_submitters"(uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_instance_submitters"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_instance_submitters"(uuid) TO "pm_app";
