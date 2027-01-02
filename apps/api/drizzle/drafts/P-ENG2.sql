-- P-ENG2: a project may publish its own version of a workflow template (ADR-0014 D3, ER-5).
-- Rollback: while no row names a project, drop the index, the constraint and the column. Once one
-- does, restore the backup taken before the upgrade: template versions are append-only (a trigger
-- refuses every delete), instances point at them, and without the column a project's own chain
-- would apply to every project of the tenant.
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
-- 'cancelled', restore the old status checks, and on all three timer tables drop the partial
-- unique index and put back the unique constraint `*_workflow_timer_step_kind_level_uq`. The
-- constraint needs one row per step, kind and level: delete the cancelled rows that have a
-- replacement first.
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

--> statement-breakpoint
-- Delegation (ADR-0014 D2). Rollback: drop the function, the table and the three columns.
ALTER TABLE "workflow_decision" ADD COLUMN "acting_for_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD COLUMN "acting_for_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD COLUMN "acting_for_user_id" uuid;
--> statement-breakpoint
CREATE TABLE "workflow_delegation" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "owner_org_id" uuid NOT NULL,
  "delegator_user_id" uuid NOT NULL,
  "delegate_user_id" uuid NOT NULL,
  "starts_on" date NOT NULL,
  "ends_on" date NOT NULL,
  "template_key" text,
  "project_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "workflow_delegation_dates" CHECK ("starts_on" <= "ends_on"),
  CONSTRAINT "workflow_delegation_not_self" CHECK ("delegator_user_id" <> "delegate_user_id"),
  CONSTRAINT "workflow_delegation_project_fk" FOREIGN KEY ("tenant_id", "project_id")
    REFERENCES "public"."projects"("tenant_id", "id") ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "workflow_delegation_in_force_idx" ON "workflow_delegation"
  USING btree ("tenant_id", "project_id", "owner_org_id", "ends_on");
--> statement-breakpoint
ALTER TABLE "workflow_delegation" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_delegation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_delegation" AS PERMISSIVE FOR ALL TO "pm_app"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "project_id" = nullif(current_setting('app.project_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "workflow_delegation" AS RESTRICTIVE FOR ALL TO "pm_app"
  USING ("owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid)
  WITH CHECK ("owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "definer_scope" ON "workflow_delegation" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer"
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "workflow_delegation" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("revoked_at") ON "workflow_delegation" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ON "workflow_delegation" TO "pm_workflow_definer";
--> statement-breakpoint
-- R10: tenant and project come from the transaction, never from an argument. The company is an
-- argument because the caller is often another one: the submitter opens the reviewer's step.
CREATE FUNCTION "workflow_delegations_in_force"(p_org uuid, p_on date)
  RETURNS TABLE (delegator_user_id uuid, delegate_user_id uuid, template_key text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.delegator_user_id, d.delegate_user_id, d.template_key
    FROM public.workflow_delegation d
   WHERE d.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
     AND d.project_id = nullif(current_setting('app.project_id', true), '')::uuid
     AND d.owner_org_id = p_org AND d.revoked_at IS NULL
     AND p_on BETWEEN d.starts_on AND d.ends_on
     -- Both still take part: nobody stands in for a person who has left, or after leaving.
     AND (
       SELECT count(DISTINCT m.user_id) FROM public.project_members m
         JOIN public.participants p ON p.tenant_id = m.tenant_id AND p.id = m.participant_id
         JOIN public.users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
        WHERE m.tenant_id = d.tenant_id AND m.project_id = d.project_id
          AND m.user_id IN (d.delegator_user_id, d.delegate_user_id)
          AND m.deleted_at IS NULL AND u.deleted_at IS NULL
          AND p.organisation_id = p_org AND p.status = 'active' AND p.access_mode = 'user'
          AND p.deleted_at IS NULL
     ) = 2
$$;
--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";
--> statement-breakpoint
ALTER FUNCTION "workflow_delegations_in_force"(uuid, date) OWNER TO "pm_workflow_definer";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_delegations_in_force"(uuid, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_delegations_in_force"(uuid, date) TO "pm_app";
