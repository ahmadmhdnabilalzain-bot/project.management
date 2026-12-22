-- Slice P-ENG2: the record hooks.
--
-- `prior_actors`: who acted in earlier instances of a record, so maker-checker holds across a restart.
-- `template_version` on a step: the version its cycle ran on, so a repeated request is judged as it was.
--
-- No record module is connected to the engine yet, so these tables should be empty. Rows that do
-- exist are filled, in the window of migration 0014: FORCE ROW LEVEL SECURITY, the closed-instance
-- guard and the open-parent guard are off for this transaction only. The migration stops, changing
-- nothing, when a step belongs to an earlier cycle: a resubmission may have moved the instance to a
-- newer version, and nothing stored says which one the step ran on. That cannot be settled by hand:
-- such a database needs a corrected migration, and the error names a query that lists its steps.
ALTER TABLE "workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD COLUMN "prior_actors" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_prior_actors_array" CHECK (jsonb_typeof("workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_prior_actors_array" CHECK (jsonb_typeof("grt_workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_prior_actors_array" CHECK (jsonb_typeof("con_workflow_instance"."prior_actors") = 'array');
--> statement-breakpoint
ALTER TABLE "workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "template_version" integer;
--> statement-breakpoint
ALTER TABLE "workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_decision" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_instance" DISABLE TRIGGER "workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "workflow_step" DISABLE TRIGGER "workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" DISABLE TRIGGER "grt_workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" DISABLE TRIGGER "grt_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" DISABLE TRIGGER "con_workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "con_workflow_step" DISABLE TRIGGER "con_workflow_step_parent_open";
--> statement-breakpoint
DO $$
DECLARE
  family text;
  unsettled bigint;
BEGIN
  FOREACH family IN ARRAY ARRAY['', 'grt_', 'con_'] LOOP
    EXECUTE format($sql$
      UPDATE %1$I step SET template_version = instance.template_version
        FROM %2$I instance
       WHERE instance.tenant_id = step.tenant_id AND instance.id = step.instance_id
         AND instance.cycle = step.cycle
    $sql$, family || 'workflow_step', family || 'workflow_instance');
    EXECUTE format('SELECT count(*) FROM %I WHERE template_version IS NULL', family || 'workflow_step')
      INTO unsettled;
    IF unsettled > 0 THEN
      RAISE EXCEPTION '% step(s) of an earlier cycle in %: nothing stored says which template_version they ran on. Nothing was changed.',
        unsettled, family || 'workflow_step'
        USING ERRCODE = 'not_null_violation',
              HINT = format('This database needs a corrected migration. List the steps: SELECT s.id, s.instance_id, s.cycle FROM %I s JOIN %I i ON i.tenant_id = s.tenant_id AND i.id = s.instance_id WHERE s.cycle <> i.cycle', family || 'workflow_step', family || 'workflow_instance');
    END IF;
    -- Every submitter and every decider of the instances before this one, as `actorsOf` reads them.
    EXECUTE format($sql$
      WITH RECURSIVE earlier AS (
        SELECT tenant_id, id AS target_id, previous_instance_id AS earlier_id
          FROM %1$I WHERE previous_instance_id IS NOT NULL
        UNION ALL
        SELECT earlier.tenant_id, earlier.target_id, instance.previous_instance_id
          FROM earlier
          JOIN %1$I instance
            ON instance.tenant_id = earlier.tenant_id AND instance.id = earlier.earlier_id
         WHERE instance.previous_instance_id IS NOT NULL
      ), actor AS (
        SELECT earlier.tenant_id, earlier.target_id, NULL::text AS step_key, submitter AS actor_id
          FROM earlier
          JOIN %1$I instance
            ON instance.tenant_id = earlier.tenant_id AND instance.id = earlier.earlier_id,
               jsonb_array_elements_text(instance.submitter_ids) submitter
        UNION
        SELECT earlier.tenant_id, earlier.target_id, decision.step_key, decision.actor_id::text
          FROM earlier
          JOIN %2$I decision
            ON decision.tenant_id = earlier.tenant_id AND decision.instance_id = earlier.earlier_id
         WHERE decision.actor_id IS NOT NULL
      ), people AS (
        SELECT tenant_id, target_id,
               jsonb_agg(jsonb_build_object('stepKey', step_key, 'actorId', actor_id)
                         ORDER BY step_key, actor_id) AS actors
          FROM actor GROUP BY tenant_id, target_id
      )
      UPDATE %1$I target SET prior_actors = people.actors
        FROM people
       WHERE target.tenant_id = people.tenant_id AND target.id = people.target_id
    $sql$, family || 'workflow_instance', family || 'workflow_decision');
  END LOOP;
END;
$$;
--> statement-breakpoint
ALTER TABLE "workflow_instance" ENABLE TRIGGER "workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "workflow_step" ENABLE TRIGGER "workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE TRIGGER "grt_workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE TRIGGER "grt_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ENABLE TRIGGER "con_workflow_instance_closed_terminal";
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE TRIGGER "con_workflow_step_parent_open";
--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_decision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ALTER COLUMN "template_version" SET NOT NULL;
