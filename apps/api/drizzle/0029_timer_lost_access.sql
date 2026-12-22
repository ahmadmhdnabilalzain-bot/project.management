-- A timer held back because its scope lost sight of the record is never parked, and a deemed outcome
-- held back that way is not granted (ADR-0014, Amendment 4). The row remembers that it happened.
ALTER TABLE "workflow_timer_attempt" ADD COLUMN "access_lost_at" timestamp with time zone;--> statement-breakpoint
-- Failures other than lost access are counted apart, so that refusals never bring a timer closer
-- to being parked. `limit_crossed_by` names the transaction whose try reached a limit, so that one
-- try, and only that one, raises the alert.
ALTER TABLE "workflow_timer_attempt" ADD COLUMN "error_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" ADD COLUMN "limit_crossed_by" bigint;--> statement-breakpoint
-- Rows written under P-TMR. FORCE ROW LEVEL SECURITY is off for this transaction only. A timer it
-- parked for lost access is released, keeps the mark of the loss and is tried at the next pass.
ALTER TABLE "workflow_timer_attempt" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "workflow_timer_attempt"
   SET access_lost_at = coalesce(parked_at, next_attempt_at, now()), parked_at = NULL, next_attempt_at = NULL
 WHERE last_error_code = 'NO_ACCESS';--> statement-breakpoint
UPDATE "workflow_timer_attempt" SET error_attempts = attempts
 WHERE last_error_code IS NOT NULL AND last_error_code <> 'NO_ACCESS';--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The trigger of P-TMR writes these; the application gets no privilege on them, and the tick reads.
CREATE OR REPLACE FUNCTION "workflow_timer_attempt_count"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  tries integer;
BEGIN
  IF current_user <> 'pm_app' THEN
    RETURN NEW;
  END IF;
  IF NEW.last_error_code IS NULL THEN
    IF OLD.parked_at IS NULL THEN
      RETURN NULL;
    END IF;
    NEW.attempts := 0;
    NEW.error_attempts := 0;
    NEW.next_attempt_at := NULL;
    NEW.parked_at := NULL;
    NEW.limit_crossed_by := NULL;
    RETURN NEW;
  END IF;
  IF OLD.parked_at IS NOT NULL THEN
    -- Nothing more is counted, but a loss of access is still remembered: a deemed outcome that
    -- was held back for it must stay withheld after a retry.
    IF NEW.last_error_code = 'NO_ACCESS' AND OLD.access_lost_at IS NULL THEN
      OLD.access_lost_at := now();
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;
  NEW.attempts := OLD.attempts + 1;
  IF NEW.last_error_code = 'NO_ACCESS' THEN
    tries := NEW.attempts - OLD.error_attempts;
    NEW.access_lost_at := coalesce(OLD.access_lost_at, now());
    IF tries = 8 THEN
      NEW.limit_crossed_by := pg_current_xact_id()::text::bigint;
    END IF;
  ELSE
    tries := OLD.error_attempts + 1;
    NEW.error_attempts := tries;
    IF tries >= 8 THEN
      NEW.parked_at := now();
      NEW.limit_crossed_by := pg_current_xact_id()::text::bigint;
    END IF;
  END IF;
  -- The wait follows the count of this cause. The exponent is capped: doubling stops mattering,
  -- and a blocked timer is retried for months.
  NEW.next_attempt_at := now() + make_interval(secs => least(60 * power(2, least(tries - 1, 10)), 3600));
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
