-- P-ENG2: a project may publish its own version of a workflow template (ADR-0014 D3, ER-5).
-- Rollback: drop the column; every existing row stays tenant-wide.
ALTER TABLE "workflow_template_version" ADD COLUMN "scope_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "workflow_template_version" ADD CONSTRAINT "workflow_template_version_scope_project_fk"
  FOREIGN KEY ("tenant_id", "scope_project_id") REFERENCES "public"."projects"("tenant_id", "id");
--> statement-breakpoint
CREATE INDEX "workflow_template_version_scope_idx" ON "workflow_template_version"
  USING btree ("tenant_id", "scope_project_id", "template_key");

--> statement-breakpoint
-- The clarification pause (ADR-0014 D3): a question waits on an open step, the clock may stop.
-- Rollback: drop the triggers, the function and the three columns, set 'paused' timers to
-- 'cancelled' and restore the old status checks.
ALTER TABLE "workflow_step" ADD COLUMN "awaiting_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "workflow_step" ADD COLUMN "remaining_business_ms" bigint;
--> statement-breakpoint
ALTER TABLE "workflow_step" ADD COLUMN "clarifications" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_clarifications_list"
  CHECK (jsonb_typeof("workflow_step"."clarifications") = 'array');
--> statement-breakpoint
GRANT UPDATE ("awaiting_since", "remaining_business_ms", "clarifications") ON "workflow_step" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_status_valid";
--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_status_valid"
  CHECK ("workflow_timer"."status" in ('pending', 'paused', 'fired', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_step_kind_level_uq";
--> statement-breakpoint
-- One live timer per step, kind and level: cancelled ones stay beside their replacements.
CREATE UNIQUE INDEX "workflow_timer_step_kind_level_uq" ON "workflow_timer"
  USING btree ("tenant_id", "project_id", "step_id", "kind", "level") WHERE "workflow_timer"."status" <> 'cancelled';
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "awaiting_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "remaining_business_ms" bigint;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD COLUMN "clarifications" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD CONSTRAINT "grt_workflow_step_clarifications_list"
  CHECK (jsonb_typeof("grt_workflow_step"."clarifications") = 'array');
--> statement-breakpoint
GRANT UPDATE ("awaiting_since", "remaining_business_ms", "clarifications") ON "grt_workflow_step" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" DROP CONSTRAINT "grt_workflow_timer_status_valid";
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ADD CONSTRAINT "grt_workflow_timer_status_valid"
  CHECK ("grt_workflow_timer"."status" in ('pending', 'paused', 'fired', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" DROP CONSTRAINT "grt_workflow_timer_step_kind_level_uq";
--> statement-breakpoint
-- One live timer per step, kind and level: cancelled ones stay beside their replacements.
CREATE UNIQUE INDEX "grt_workflow_timer_step_kind_level_uq" ON "grt_workflow_timer"
  USING btree ("tenant_id", "project_id", "record_type", "record_id", "step_id", "kind", "level") WHERE "grt_workflow_timer"."status" <> 'cancelled';
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "awaiting_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "remaining_business_ms" bigint;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD COLUMN "clarifications" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD CONSTRAINT "con_workflow_step_clarifications_list"
  CHECK (jsonb_typeof("con_workflow_step"."clarifications") = 'array');
--> statement-breakpoint
GRANT UPDATE ("awaiting_since", "remaining_business_ms", "clarifications") ON "con_workflow_step" TO "pm_app";
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" DROP CONSTRAINT "con_workflow_timer_status_valid";
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD CONSTRAINT "con_workflow_timer_status_valid"
  CHECK ("con_workflow_timer"."status" in ('pending', 'paused', 'fired', 'cancelled'));
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" DROP CONSTRAINT "con_workflow_timer_step_kind_level_uq";
--> statement-breakpoint
-- One live timer per step, kind and level: cancelled ones stay beside their replacements.
CREATE UNIQUE INDEX "con_workflow_timer_step_kind_level_uq" ON "con_workflow_timer"
  USING btree ("tenant_id", "project_id", "contract_id", "step_id", "kind", "level") WHERE "con_workflow_timer"."status" <> 'cancelled';
--> statement-breakpoint
CREATE FUNCTION "workflow_keep_clarifications"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF jsonb_array_length(NEW.clarifications) < jsonb_array_length(OLD.clarifications) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(OLD.clarifications) WITH ORDINALITY AS kept(entry, position)
     WHERE NEW.clarifications -> (kept.position::int - 1) IS DISTINCT FROM kept.entry
  ) THEN
    RAISE EXCEPTION 'clarifications are append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "workflow_step_clarifications_kept" BEFORE UPDATE OF "clarifications" ON "workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_keep_clarifications"();
--> statement-breakpoint
ALTER TABLE "workflow_step" ENABLE ALWAYS TRIGGER "workflow_step_clarifications_kept";
--> statement-breakpoint
CREATE TRIGGER "grt_workflow_step_clarifications_kept" BEFORE UPDATE OF "clarifications" ON "grt_workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_keep_clarifications"();
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ALWAYS TRIGGER "grt_workflow_step_clarifications_kept";
--> statement-breakpoint
CREATE TRIGGER "con_workflow_step_clarifications_kept" BEFORE UPDATE OF "clarifications" ON "con_workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_keep_clarifications"();
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE ALWAYS TRIGGER "con_workflow_step_clarifications_kept";
