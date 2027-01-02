-- M13-3b: the assessment and decision of a deviation.
CREATE TABLE "deviation_owner_rules" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"owner_always" boolean NOT NULL,
	"reserved_severities" text[] NOT NULL,
	CONSTRAINT "deviation_owner_rules_pk" PRIMARY KEY("tenant_id","contract_id"),
	CONSTRAINT "deviation_owner_rules_severities_valid" CHECK ("deviation_owner_rules"."reserved_severities" <@ array['minor', 'major', 'critical']::text[])
);
--> statement-breakpoint
ALTER TABLE "deviation_owner_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "deviation_owner_rules" ADD CONSTRAINT "deviation_owner_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deviation_owner_rules" ADD CONSTRAINT "deviation_owner_rules_contract_fk" FOREIGN KEY ("tenant_id","project_id","contract_id") REFERENCES "public"."contract"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "deviation_owner_rules" AS PERMISSIVE FOR ALL TO "pm_app" USING ("deviation_owner_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviation_owner_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("deviation_owner_rules"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "deviation_owner_rules"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "approval_policy_insert" ON "deviation_owner_rules" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_owner_rules"."tenant_id" and c.contract_id = "deviation_owner_rules"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "deviation_owner_rules"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "approval_policy_update" ON "deviation_owner_rules" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_owner_rules"."tenant_id" and c.contract_id = "deviation_owner_rules"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "deviation_owner_rules"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null)) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_owner_rules"."tenant_id" and c.contract_id = "deviation_owner_rules"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('employer')) and exists (select 1 from participants p where p.tenant_id = "deviation_owner_rules"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));
--> statement-breakpoint
ALTER TABLE "deviation_owner_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The flags of a contract's approval policy that hold no money, for the consultant who may not read
-- the policy. Runs as the writer: only the employer writes either row.
CREATE FUNCTION "public"."contract_approval_policies_mirror"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.deviation_owner_rules
    (tenant_id, project_id, contract_id, owner_always, reserved_severities)
  VALUES (NEW.tenant_id, NEW.project_id, NEW.contract_id, NEW.owner_approval_always,
          NEW.owner_reserved_deviation_severities)
  ON CONFLICT (tenant_id, contract_id) DO UPDATE
    SET owner_always = excluded.owner_always, reserved_severities = excluded.reserved_severities;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."contract_approval_policies_mirror"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "contract_approval_policies_mirror" AFTER INSERT OR UPDATE ON "contract_approval_policies"
  FOR EACH ROW EXECUTE FUNCTION "public"."contract_approval_policies_mirror"();--> statement-breakpoint
-- Who moves a deviation where (design variations-and-deviations §5.4). The database also says
-- whether the owner must decide: the application cannot write that column.
CREATE OR REPLACE FUNCTION "public"."deviations_keep_history"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  assessor boolean;
  contractor boolean;
  employer boolean;
  starting boolean := OLD.status = 'raised' AND NEW.status = 'under_assessment';
BEGIN
  IF OLD.status IN ('closed', 'withdrawn', 'superseded') THEN
    RAISE EXCEPTION 'an ended deviation is not changed' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(bool_or(c.role IN ('engineer', 'pmc')), false),
         coalesce(bool_or(c.role = 'contractor'), false),
         coalesce(bool_or(c.role = 'employer'), false)
    INTO assessor, contractor, employer
    FROM public.contract_party c
   WHERE c.tenant_id = OLD.tenant_id AND c.contract_id = OLD.contract_id
     AND c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (CASE OLD.status
       WHEN 'raised' THEN CASE
         WHEN NEW.status = 'withdrawn' THEN OLD.raised_by_org_id IS NOT DISTINCT FROM party
         WHEN NEW.status IN ('superseded', 'under_assessment') THEN assessor
         ELSE false END
       WHEN 'under_assessment' THEN CASE NEW.status
         WHEN 'awaiting_owner' THEN assessor AND OLD.owner_approval_required IS TRUE
         WHEN 'accepted' THEN assessor AND OLD.owner_approval_required IS FALSE
         WHEN 'rejected' THEN assessor
         ELSE false END
       WHEN 'awaiting_owner' THEN employer AND NEW.status IN ('accepted', 'rejected')
       ELSE false END) THEN
    RAISE EXCEPTION 'a deviation does not go that way' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.end_reason IS DISTINCT FROM OLD.end_reason AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a reason is given with the step' USING ERRCODE = 'check_violation';
  END IF;

  -- What was found is said by the company that found it, while it is only raised. The consultant
  -- who starts the assessment states its gravity, and the clause where none was named.
  IF (NEW.title_en, NEW.title_ar, NEW.description, NEW.lang, NEW.category,
      NEW.discipline_code, NEW.location_node_id)
     IS DISTINCT FROM
     (OLD.title_en, OLD.title_ar, OLD.description, OLD.lang, OLD.category,
      OLD.discipline_code, OLD.location_node_id)
     AND NOT (OLD.status = 'raised' AND OLD.raised_by_org_id IS NOT DISTINCT FROM party) THEN
    RAISE EXCEPTION 'only its raiser changes a finding' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.severity, NEW.affects_authority_approval, NEW.spec_section_ref)
     IS DISTINCT FROM (OLD.severity, OLD.affects_authority_approval, OLD.spec_section_ref)
     AND NOT (OLD.status = 'raised' AND OLD.raised_by_org_id IS NOT DISTINCT FROM party)
     AND NOT (starting AND assessor
              AND (OLD.spec_section_ref IS NULL
                   OR NEW.spec_section_ref IS NOT DISTINCT FROM OLD.spec_section_ref)) THEN
    RAISE EXCEPTION 'only its raiser changes a finding' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.ref IS DISTINCT FROM OLD.ref AND NOT (starting AND OLD.ref IS NULL) THEN
    RAISE EXCEPTION 'a deviation is numbered once' USING ERRCODE = 'check_violation';
  END IF;
  IF starting THEN
    IF NEW.ref IS NULL OR NEW.spec_section_ref IS NULL THEN
      RAISE EXCEPTION 'an assessed deviation has a number and a clause' USING ERRCODE = 'check_violation';
    END IF;
    -- A cost sends it to the owner: the consultant may not read its size (L-086). Without a
    -- rule for the contract the owner decides. The assessor restates gravity, and may not lower
    -- what was stated into the consultant's own authority: the stricter statement counts.
    NEW.owner_approval_required :=
      NEW.has_cost OR 'critical' IN (OLD.severity, NEW.severity)
      OR OLD.affects_authority_approval OR NEW.affects_authority_approval
      OR NEW.source_kind = 'value_engineering'
      OR NOT EXISTS (
        SELECT 1 FROM public.deviation_owner_rules r
         WHERE r.tenant_id = NEW.tenant_id AND r.contract_id = NEW.contract_id
           AND NOT r.owner_always
           AND NOT (ARRAY[OLD.severity, NEW.severity] && r.reserved_severities));
  ELSIF NEW.owner_approval_required IS DISTINCT FROM OLD.owner_approval_required THEN
    RAISE EXCEPTION 'the database says who decides' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('accepted', 'rejected') THEN
    IF NEW.decision IS DISTINCT FROM
         (CASE NEW.status WHEN 'accepted' THEN 'accepted' ELSE 'rejected_rework' END)
       OR NEW.decided_at IS NULL THEN
      RAISE EXCEPTION 'a decision says what was decided and when' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (NEW.decision, NEW.decided_at) IS DISTINCT FROM (OLD.decision, OLD.decided_at) THEN
    RAISE EXCEPTION 'a decision is written with its step' USING ERRCODE = 'check_violation';
  END IF;
  -- The assessor binds the first chain. A cost that arrives later starts it again, with the
  -- owner's step, in the contractor's transaction.
  IF NEW.workflow_instance_id IS DISTINCT FROM OLD.workflow_instance_id
     AND NOT (OLD.status = 'under_assessment'
              AND ((assessor AND OLD.workflow_instance_id IS NULL)
                   OR (contractor AND OLD.has_cost))) THEN
    RAISE EXCEPTION 'a chain is bound once' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.has_cost AND NOT NEW.has_cost THEN
    RAISE EXCEPTION 'a cost is not unsaid' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.has_cost AND NOT OLD.has_cost THEN
    IF OLD.status NOT IN ('raised', 'under_assessment') OR NOT EXISTS (
      SELECT 1 FROM public.deviation_commercial c
       WHERE c.tenant_id = NEW.tenant_id AND c.deviation_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'has_cost follows the cost row' USING ERRCODE = 'check_violation';
    END IF;
    -- A first cost during the assessment takes the decision to the owner (L-086).
    IF OLD.status = 'under_assessment' THEN
      NEW.owner_approval_required := true;
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
GRANT SELECT, INSERT ON "deviation_owner_rules" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("owner_always", "reserved_severities") ON "deviation_owner_rules" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("ref", "decision", "decided_at", "workflow_instance_id") ON "deviations" TO "pm_app";--> statement-breakpoint
CREATE POLICY "deviation_owner_rules_parties" ON "deviation_owner_rules" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_owner_rules"."tenant_id" and c.contract_id = "deviation_owner_rules"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid) and exists (select 1 from participants p where p.tenant_id = "deviation_owner_rules"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active', 'suspended') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
-- The two policies below change a table of M13-3a, which is numbered. Row security is on already;
-- saying so names the table to the schema check (RULINGS section 11) until this draft is numbered.
ALTER TABLE "deviation_commercial" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER POLICY "deviation_cost_insert" ON "deviation_commercial" TO pm_app WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status in ('raised', 'under_assessment')));--> statement-breakpoint
ALTER POLICY "deviation_cost_update" ON "deviation_commercial" TO pm_app USING (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status in ('raised', 'under_assessment'))) WITH CHECK (exists (select 1 from contract_party c where c.tenant_id = "deviation_commercial"."tenant_id" and c.contract_id = "deviation_commercial"."contract_id" and c.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid and c.role in ('contractor')) and exists (select 1 from participants p where p.tenant_id = "deviation_commercial"."tenant_id" and p.id = nullif(current_setting('app.participant_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null) and exists (select 1 from deviations d where d.tenant_id = "deviation_commercial"."tenant_id" and d.id = "deviation_commercial"."deviation_id" and d.status in ('raised', 'under_assessment')));
