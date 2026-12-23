-- Integrity rules of the workflow tables (ADR-0014), in the database as the application keeps them.
--
-- 1. A decision, a timer and a contract work item belong to the same instance, and to the same
--    record or contract, as the step they name.
-- 2. The two work-item functions act only on a step the calling company can read, and open an item
--    only for a user of an active participant of the project (the timer: also a suspended one).
--    Closing can name one person.
--
-- Locks. The runner applies a file in one transaction, so each lock below lasts until it commits.
--   ADD CONSTRAINT ... UNIQUE: ACCESS EXCLUSIVE on the step table while its index is built.
--   DROP CONSTRAINT: ACCESS EXCLUSIVE on the child table, and on the step table.
--   ADD FOREIGN KEY ... NOT VALID: SHARE ROW EXCLUSIVE on the child and the step table; no scan.
--   NO FORCE and FORCE ROW LEVEL SECURITY: ACCESS EXCLUSIVE on all ten tables.
--   VALIDATE CONSTRAINT: scans the child and reads the step table, under the locks above.
-- So reads and writes of these tables wait for the whole file. Approvals are few per installation.
-- A row that does not fit stops the migration and changes nothing. The hint lists such rows: row
-- security is forced on these tables, so it lifts that for its own transaction and rolls back.
-- Data: no row is changed.
-- Rollback/restore: drop the new foreign keys and unique constraints, put back the three
-- (tenant_id, step_id) keys of decisions and the functions of 0035, and drop the grants below.

ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_identity_uq" UNIQUE("tenant_id","id","instance_id");--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD CONSTRAINT "grt_workflow_step_identity_uq" UNIQUE("tenant_id","id","instance_id","record_type","record_id");--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD CONSTRAINT "con_workflow_step_identity_uq" UNIQUE("tenant_id","id","instance_id","contract_id");--> statement-breakpoint
ALTER TABLE "workflow_decision" DROP CONSTRAINT "workflow_decision_step_fk";--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD CONSTRAINT "workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id") REFERENCES "public"."workflow_step"("tenant_id","id","instance_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id") REFERENCES "public"."workflow_step"("tenant_id","id","instance_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" DROP CONSTRAINT "grt_workflow_decision_step_fk";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD CONSTRAINT "grt_workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id","record_type","record_id") REFERENCES "public"."grt_workflow_step"("tenant_id","id","instance_id","record_type","record_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ADD CONSTRAINT "grt_workflow_timer_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id","record_type","record_id") REFERENCES "public"."grt_workflow_step"("tenant_id","id","instance_id","record_type","record_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" DROP CONSTRAINT "con_workflow_decision_step_fk";--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD CONSTRAINT "con_workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id","contract_id") REFERENCES "public"."con_workflow_step"("tenant_id","id","instance_id","contract_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD CONSTRAINT "con_workflow_timer_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id","contract_id") REFERENCES "public"."con_workflow_step"("tenant_id","id","instance_id","contract_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE "con_work_item" ADD CONSTRAINT "con_work_item_step_fk" FOREIGN KEY ("tenant_id","step_id","instance_id","contract_id") REFERENCES "public"."con_workflow_step"("tenant_id","id","instance_id","contract_id") ON DELETE restrict NOT VALID;--> statement-breakpoint
-- Row security is forced on these tables, so the key check, which runs as their owner, would see no
-- row and pass over anything. FORCE is lifted and put back in this same transaction. The window is
-- safe only because the file runs as ONE transaction and each table stays under ACCESS EXCLUSIVE to the
-- end of it (as 0014 and 0019 do). Do not run its statements outside one.
ALTER TABLE "workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_timer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_work_item" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "workflow_decision" VALIDATE CONSTRAINT "workflow_decision_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of workflow_decision does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE workflow_decision NO FORCE ROW LEVEL SECURITY; ALTER TABLE workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from workflow_decision c where not exists (select 1 from workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "workflow_timer" VALIDATE CONSTRAINT "workflow_timer_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of workflow_timer does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE workflow_timer NO FORCE ROW LEVEL SECURITY; ALTER TABLE workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from workflow_timer c where not exists (select 1 from workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "grt_workflow_decision" VALIDATE CONSTRAINT "grt_workflow_decision_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of grt_workflow_decision does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE grt_workflow_decision NO FORCE ROW LEVEL SECURITY; ALTER TABLE grt_workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from grt_workflow_decision c where not exists (select 1 from grt_workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id AND s.record_type = c.record_type AND s.record_id = c.record_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "grt_workflow_timer" VALIDATE CONSTRAINT "grt_workflow_timer_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of grt_workflow_timer does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE grt_workflow_timer NO FORCE ROW LEVEL SECURITY; ALTER TABLE grt_workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from grt_workflow_timer c where not exists (select 1 from grt_workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id AND s.record_type = c.record_type AND s.record_id = c.record_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "con_workflow_decision" VALIDATE CONSTRAINT "con_workflow_decision_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of con_workflow_decision does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE con_workflow_decision NO FORCE ROW LEVEL SECURITY; ALTER TABLE con_workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from con_workflow_decision c where not exists (select 1 from con_workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id AND s.contract_id = c.contract_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "con_workflow_timer" VALIDATE CONSTRAINT "con_workflow_timer_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of con_workflow_timer does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE con_workflow_timer NO FORCE ROW LEVEL SECURITY; ALTER TABLE con_workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from con_workflow_timer c where not exists (select 1 from con_workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id AND s.contract_id = c.contract_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
DO $$
BEGIN
	ALTER TABLE "con_work_item" VALIDATE CONSTRAINT "con_work_item_step_fk";
EXCEPTION WHEN foreign_key_violation THEN
	RAISE EXCEPTION 'a row of con_work_item does not fit the step it names'
		USING ERRCODE = 'foreign_key_violation',
		HINT = 'As the role that ran the upgrade, in one session: BEGIN; ALTER TABLE con_work_item NO FORCE ROW LEVEL SECURITY; ALTER TABLE con_workflow_step NO FORCE ROW LEVEL SECURITY; select c.id from con_work_item c where not exists (select 1 from con_workflow_step s where s.tenant_id = c.tenant_id AND s.id = c.step_id AND s.instance_id = c.instance_id AND s.contract_id = c.contract_id); ROLLBACK;';
END;
$$;--> statement-breakpoint
ALTER TABLE "workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_work_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- What the functions read besides the work items. Row security: users and project_members by their
-- tenant policy, the step tables by definer_stuck_read; the functions filter the project.
ALTER TABLE "record_party_grant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "workflow_definer_select" ON "record_party_grant" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("record_party_grant"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_party_grant"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "record_type", "record_id", "org_id") ON "record_party_grant" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "id", "deleted_at") ON "users" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "user_id", "participant_id", "deleted_at") ON "project_members" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("project_id") ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("id") ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("record_type", "record_id") ON "grt_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ("contract_id") ON "con_workflow_step" TO "pm_workflow_definer";--> statement-breakpoint
CREATE OR REPLACE FUNCTION "workflow_work_item_open"(
  p_instance_class text,
  p_instance_id uuid,
  p_step_id uuid,
  p_step_key text,
  p_record_type text,
  p_record_id uuid,
  p_contract_id uuid,
  p_owner_org_id uuid,
  p_owner_user_id uuid,
  p_due_at timestamptz
) RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_system boolean := coalesce(current_setting('app.system_writer', true), '') = 'workflow_timer';
  v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
  v_id uuid := gen_random_uuid();
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_open needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.grt_caller_may_write() THEN
    RAISE EXCEPTION 'workflow_work_item_open: the calling organisation is not active on the project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_instance_class NOT IN ('wsh', 'grt', 'con') THEN
    RAISE EXCEPTION 'unknown instance class %', p_instance_class USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (p_instance_class = 'con') <> (p_contract_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a contract id belongs to CON items and only to them' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_instance_class = 'con' THEN
    IF v_participant IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contract_party cp
        JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
       WHERE cp.tenant_id = v_tenant AND cp.contract_id = p_contract_id AND cp.participant_id = v_participant
         AND (p.status = 'active' OR (v_system AND p.status = 'suspended')) AND p.access_mode = 'user' AND p.deleted_at IS NULL
    ) THEN
      -- A party to the contract whose appointment no longer counts: the tick reads it as NO_ACCESS.
      IF v_system OR EXISTS (
        SELECT 1 FROM public.contract_party cp
         WHERE cp.tenant_id = v_tenant AND cp.contract_id = p_contract_id AND cp.participant_id = v_participant
      ) THEN
        RAISE EXCEPTION 'no access to open the work item of step %', p_step_id USING ERRCODE = 'WF001';
      END IF;
      RAISE EXCEPTION 'the caller is not a party to the contract' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  -- The step named: open, of this class, project and instance, about the record given, and as far
  -- as the calling company reads it.
  IF NOT EXISTS (
    SELECT 1 FROM public.workflow_step s
      JOIN public.workflow_instance i ON i.tenant_id = s.tenant_id AND i.id = s.instance_id
     WHERE p_instance_class = 'wsh' AND s.tenant_id = v_tenant AND s.project_id = v_project
       AND s.id = p_step_id AND s.instance_id = p_instance_id AND s.status = 'open'
       AND i.record_type = p_record_type AND i.record_id = p_record_id
    UNION ALL
    SELECT 1 FROM public.grt_workflow_step s
     WHERE p_instance_class = 'grt' AND s.tenant_id = v_tenant AND s.project_id = v_project
       AND s.id = p_step_id AND s.instance_id = p_instance_id AND s.status = 'open'
       AND s.record_type = p_record_type AND s.record_id = p_record_id
       AND EXISTS (
         SELECT 1 FROM public.record_party_grant g
          WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.record_type = s.record_type
            AND g.record_id = s.record_id AND g.org_id = v_party
       )
    UNION ALL
    SELECT 1 FROM public.con_workflow_step s
      JOIN public.con_workflow_instance i ON i.tenant_id = s.tenant_id AND i.id = s.instance_id
     WHERE p_instance_class = 'con' AND s.tenant_id = v_tenant AND s.project_id = v_project
       AND s.id = p_step_id AND s.instance_id = p_instance_id AND s.contract_id = p_contract_id
       AND s.status = 'open' AND i.record_type = p_record_type AND i.record_id = p_record_id
  ) THEN
    RAISE EXCEPTION 'workflow_work_item_open: no such open step of this instance' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.project_members m
      JOIN public.participants p ON p.tenant_id = m.tenant_id AND p.id = m.participant_id
      JOIN public.users u ON u.tenant_id = m.tenant_id AND u.id = m.user_id
     WHERE m.tenant_id = v_tenant AND m.project_id = v_project AND m.user_id = p_owner_user_id
       AND m.deleted_at IS NULL AND u.deleted_at IS NULL
       AND p.organisation_id = p_owner_org_id AND (p.status = 'active' OR (v_system AND p.status = 'suspended'))
       AND p.access_mode = 'user'
       AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'workflow_work_item_open: the owner is not a user of an active participant' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_instance_class = 'con' THEN
    INSERT INTO public.con_work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at, contract_id)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at, p_contract_id);
  ELSE
    INSERT INTO public.work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at);
  END IF;
  RETURN v_id;
END;
$$;--> statement-breakpoint
-- A new signature, for the one person; two-argument calls read the same.
DROP FUNCTION "workflow_work_item_close"(uuid, text);--> statement-breakpoint
CREATE FUNCTION "workflow_work_item_close"(p_step_id uuid, p_status text, p_owner_user_id uuid DEFAULT NULL) RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_system boolean := coalesce(current_setting('app.system_writer', true), '') = 'workflow_timer';
  v_plain integer;
  v_con integer;
  v_party uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_close needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.grt_caller_may_write() THEN
    RAISE EXCEPTION 'workflow_work_item_close: the calling organisation is not active on the project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'a work item closes as closed or cancelled, not %', p_status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- A step the calling company cannot read, or none: nothing is closed and nothing is told. The
  -- tick still hears that it lost access to a step with open items.
  IF NOT EXISTS (
    SELECT 1 FROM public.workflow_step s
     WHERE s.tenant_id = v_tenant AND s.project_id = v_project AND s.id = p_step_id
    UNION ALL
    SELECT 1 FROM public.grt_workflow_step s
     WHERE s.tenant_id = v_tenant AND s.project_id = v_project AND s.id = p_step_id
       AND EXISTS (
         SELECT 1 FROM public.record_party_grant g
          WHERE g.tenant_id = v_tenant AND g.project_id = v_project AND g.record_type = s.record_type
            AND g.record_id = s.record_id AND g.org_id = v_party
       )
    UNION ALL
    SELECT 1 FROM public.con_workflow_step s
     WHERE s.tenant_id = v_tenant AND s.project_id = v_project AND s.id = p_step_id
       AND EXISTS (
         SELECT 1 FROM public.contract_party cp
          WHERE cp.tenant_id = s.tenant_id AND cp.contract_id = s.contract_id AND cp.participant_id = v_participant
       )
  ) THEN
    IF v_system AND EXISTS (
      SELECT 1 FROM public.work_item w
       WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
      UNION ALL
      SELECT 1 FROM public.con_work_item w
       WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
    ) THEN
      RAISE EXCEPTION 'no access to close the work item of step %', p_step_id USING ERRCODE = 'WF001';
    END IF;
    RETURN 0;
  END IF;
  UPDATE public.work_item
     SET status = p_status, closed_at = now(), row_version = row_version + 1
   WHERE tenant_id = v_tenant AND project_id = v_project AND step_id = p_step_id AND status = 'open'
     AND (p_owner_user_id IS NULL OR owner_user_id = p_owner_user_id);
  GET DIAGNOSTICS v_plain = ROW_COUNT;
  UPDATE public.con_work_item w
     SET status = p_status, closed_at = now(), row_version = w.row_version + 1
   WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
     AND (p_owner_user_id IS NULL OR w.owner_user_id = p_owner_user_id)
     AND EXISTS (
       SELECT 1 FROM public.contract_party cp
         JOIN public.participants p ON p.tenant_id = cp.tenant_id AND p.id = cp.participant_id
        WHERE cp.tenant_id = w.tenant_id AND cp.contract_id = w.contract_id AND cp.participant_id = v_participant
          AND (p.status = 'active' OR (v_system AND p.status = 'suspended')) AND p.access_mode = 'user' AND p.deleted_at IS NULL
     );
  GET DIAGNOSTICS v_con = ROW_COUNT;
  -- Never leave a party's item open in silence. A stranger to the contract still learns nothing.
  IF EXISTS (
    SELECT 1 FROM public.con_work_item w
     WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
       AND (p_owner_user_id IS NULL OR w.owner_user_id = p_owner_user_id)
       AND (v_system OR EXISTS (
         SELECT 1 FROM public.contract_party cp
          WHERE cp.tenant_id = w.tenant_id AND cp.contract_id = w.contract_id AND cp.participant_id = v_participant
       ))
  ) THEN
    RAISE EXCEPTION 'no access to close the work item of step %', p_step_id USING ERRCODE = 'WF001';
  END IF;
  RETURN v_plain + v_con;
END;
$$;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_work_item_close"(uuid, text, uuid) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_work_item_close"(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_work_item_close"(uuid, text, uuid) TO "pm_app";
