-- A timer held back because its scope lost sight of the record is never parked, and a deemed outcome
-- held back that way is not granted (ADR-0014, Amendment 4). The row remembers that it happened.
ALTER TABLE "workflow_timer_attempt" ADD COLUMN "access_lost_at" timestamp with time zone;--> statement-breakpoint
-- The trigger of P-TMR writes it; the application gets no privilege on it, and the tick reads it.
CREATE OR REPLACE FUNCTION "workflow_timer_attempt_count"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user <> 'pm_app' THEN
    RETURN NEW;
  END IF;
  IF NEW.last_error_code IS NULL THEN
    IF OLD.parked_at IS NULL THEN
      RETURN NULL;
    END IF;
    NEW.attempts := 0;
    NEW.next_attempt_at := NULL;
    NEW.parked_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.parked_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  NEW.attempts := OLD.attempts + 1;
  -- The exponent is capped: doubling stops mattering, and a blocked timer is retried for months.
  NEW.next_attempt_at := now() + make_interval(secs => least(60 * power(2, least(OLD.attempts, 10)), 3600));
  IF NEW.last_error_code = 'NO_ACCESS' THEN
    NEW.access_lost_at := coalesce(OLD.access_lost_at, now());
  ELSIF NEW.attempts >= 8 THEN
    NEW.parked_at := now();
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
ALTER TABLE "workflow_step" ADD COLUMN "deemed_withheld_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "deemed_withheld_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "deemed_withheld_at" timestamp with time zone;--> statement-breakpoint
GRANT UPDATE ("deemed_withheld_at") ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_app";--> statement-breakpoint
CREATE OR REPLACE VIEW "workflow_step_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, NULL::uuid AS contract_id, deemed_withheld_at FROM "workflow_step"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, NULL::uuid, deemed_withheld_at FROM "grt_workflow_step"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, contract_id, deemed_withheld_at FROM "con_workflow_step";
