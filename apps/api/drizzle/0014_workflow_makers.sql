-- Maker-checker across cycles, and the organisation a decision is made for (ADR-0014 D2, D7).
--
-- `submitter_ids`: everyone who submitted any cycle of an instance or of the revisions before it.
-- `actor_organisation_id`: the organisation a decider acted for; null only for a system decision.
--
-- Existing rows are filled here. The window below turns off FORCE ROW LEVEL SECURITY, the
-- closed-instance guard and the decision append-only trigger for this transaction only, and puts
-- them back before the end. The migration stops, changing nothing, when a value cannot be known:
--   * an instance past cycle 1: earlier cycles' submitters were overwritten on resubmission;
--   * a decision whose actor was a candidate for two organisations.
-- Neither can exist on an installation where no module uses the engine yet. If one does, take the
-- submitters from the audit trail and the organisation from the session records, and fill them by hand.
ALTER TABLE "workflow_instance" ADD COLUMN "submitter_ids" jsonb;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD COLUMN "submitter_ids" jsonb;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD COLUMN "submitter_ids" jsonb;--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD COLUMN "actor_organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD COLUMN "actor_organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD COLUMN "actor_organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "workflow_instance" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_instance" DISABLE TRIGGER "workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" DISABLE TRIGGER "grt_workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "con_workflow_instance" DISABLE TRIGGER "con_workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "workflow_decision" DISABLE TRIGGER "workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" DISABLE TRIGGER "grt_workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "con_workflow_decision" DISABLE TRIGGER "con_workflow_decision_append_only";--> statement-breakpoint
DO $$
DECLARE
  family text;
BEGIN
  FOREACH family IN ARRAY ARRAY['', 'grt_', 'con_'] LOOP
    -- A chain stays in one table family, so each family is walked from its first revision down.
    EXECUTE format($sql$
      WITH RECURSIVE chain AS (
        SELECT id, tenant_id, jsonb_build_array(submitter_id) AS people
          FROM %1$I WHERE previous_instance_id IS NULL
        UNION ALL
        SELECT child.id, child.tenant_id,
               CASE WHEN chain.people ? child.submitter_id::text THEN chain.people
                    ELSE chain.people || to_jsonb(child.submitter_id) END
          FROM %1$I child
          JOIN chain ON child.tenant_id = chain.tenant_id AND child.previous_instance_id = chain.id
      )
      UPDATE %1$I target SET submitter_ids = chain.people
        FROM chain
       WHERE target.tenant_id = chain.tenant_id AND target.id = chain.id AND target.cycle = 1
    $sql$, family || 'workflow_instance');
    EXECUTE format($sql$
      UPDATE %1$I decision SET actor_organisation_id = (
        SELECT min(candidate ->> 'organisationId')::uuid
          FROM %2$I step, jsonb_array_elements(step.candidates) candidate
         WHERE step.tenant_id = decision.tenant_id AND step.id = decision.step_id
           AND candidate ->> 'userId' = decision.actor_id::text
        HAVING count(DISTINCT candidate ->> 'organisationId') = 1
      )
       WHERE decision.actor_id IS NOT NULL
    $sql$, family || 'workflow_decision', family || 'workflow_step');
  END LOOP;
END;
$$;--> statement-breakpoint
ALTER TABLE "workflow_instance" ENABLE TRIGGER "workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE TRIGGER "grt_workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ENABLE TRIGGER "con_workflow_instance_closed_terminal";--> statement-breakpoint
ALTER TABLE "workflow_decision" ENABLE ALWAYS TRIGGER "workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ALWAYS TRIGGER "grt_workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ENABLE ALWAYS TRIGGER "con_workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The checks: an instance or decision the fill above could not settle stops the migration here.
ALTER TABLE "workflow_instance" ALTER COLUMN "submitter_ids" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ALTER COLUMN "submitter_ids" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ALTER COLUMN "submitter_ids" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_submitters_include_current" CHECK (jsonb_typeof("workflow_instance"."submitter_ids") = 'array' and "workflow_instance"."submitter_ids" ? "workflow_instance"."submitter_id"::text);--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_submitters_include_current" CHECK (jsonb_typeof("grt_workflow_instance"."submitter_ids") = 'array' and "grt_workflow_instance"."submitter_ids" ? "grt_workflow_instance"."submitter_id"::text);--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_submitters_include_current" CHECK (jsonb_typeof("con_workflow_instance"."submitter_ids") = 'array' and "con_workflow_instance"."submitter_ids" ? "con_workflow_instance"."submitter_id"::text);--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD CONSTRAINT "workflow_decision_actor_organisation" CHECK (("workflow_decision"."actor_id" is null) = ("workflow_decision"."actor_organisation_id" is null));--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD CONSTRAINT "grt_workflow_decision_actor_organisation" CHECK (("grt_workflow_decision"."actor_id" is null) = ("grt_workflow_decision"."actor_organisation_id" is null));--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD CONSTRAINT "con_workflow_decision_actor_organisation" CHECK (("con_workflow_decision"."actor_id" is null) = ("con_workflow_decision"."actor_organisation_id" is null));--> statement-breakpoint
GRANT UPDATE ("submitter_ids") ON "workflow_instance", "grt_workflow_instance", "con_workflow_instance" TO "pm_app";--> statement-breakpoint
-- The views gain the new column at their end; grants and security_invoker stay.
CREATE OR REPLACE VIEW "workflow_instance_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, NULL::uuid AS contract_id, previous_instance_id, close_reason_code, submitter_ids FROM "workflow_instance"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, NULL::uuid, previous_instance_id, close_reason_code, submitter_ids FROM "grt_workflow_instance"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, contract_id, previous_instance_id, close_reason_code, submitter_ids FROM "con_workflow_instance";--> statement-breakpoint
CREATE OR REPLACE VIEW "workflow_decision_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, NULL::uuid AS contract_id, actor_organisation_id FROM "workflow_decision"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, NULL::uuid, actor_organisation_id FROM "grt_workflow_decision"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, contract_id, actor_organisation_id FROM "con_workflow_decision";
--> statement-breakpoint
-- Timers that keep failing (ADR-0014 D4): the tick counts the tries, waits longer between them and
-- parks the timer as `failed` at the limit, so it cannot hold up the timers behind it.
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_status_valid";--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_attempts_valid" CHECK ("workflow_timer"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_status_valid" CHECK ("workflow_timer"."status" in ('pending', 'fired', 'cancelled', 'failed'));--> statement-breakpoint
GRANT UPDATE ("attempts", "next_attempt_at", "last_error_code") ON "workflow_timer" TO "pm_app";--> statement-breakpoint
-- A timer of a hidden instance must still be countable and parkable, or it stays at the front of the
-- queue for good. So one update skips the open-and-visible check: between `pending` and `failed`, which
-- fires nothing, by a session scoped to the timer's OWN organisation and participant (the scope the tick
-- runs under). Anyone else in the project can see the row but not postpone or park it. Both columns
-- are NOT NULL, so a missing setting (NULL) is always distinct and never opens the exemption.
DROP TRIGGER "workflow_timer_parent_open" ON "workflow_timer";--> statement-breakpoint
CREATE TRIGGER "workflow_timer_parent_open" AFTER INSERT ON "workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"();--> statement-breakpoint
CREATE TRIGGER "workflow_timer_parent_open_on_update" AFTER UPDATE ON "workflow_timer"
  FOR EACH ROW WHEN (NOT (OLD.status IN ('pending', 'failed') AND NEW.status IN ('pending', 'failed')
    AND OLD.party_org_id IS NOT DISTINCT FROM nullif(current_setting('app.party_org_id', true), '')::uuid
    AND OLD.participant_id IS NOT DISTINCT FROM nullif(current_setting('app.participant_id', true), '')::uuid))
  EXECUTE FUNCTION "workflow_child_requires_open_instance"();
