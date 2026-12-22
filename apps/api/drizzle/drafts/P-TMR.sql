-- Timers per record class, and the tick's bookkeeping apart from them (ADR-0014 D4 and D9, rule R9).
--
-- `workflow_timer` was one WSH table, so the whole project could read the deadline and ids of a
-- GRT or CON timer. GRT and CON timers move to their own tables under their class policy, and what
-- the tick writes about a timer it could not fire moves to `workflow_timer_attempt`, which only the
-- timer's own scope reads or writes.
--
-- Existing rows move here, with FORCE ROW LEVEL SECURITY off for this transaction only. The
-- migration stops, changing nothing, when a timer's instance cannot be found: its contract or
-- record would have to be guessed. To recover, find the rows the message counts and settle them by
-- hand. To roll back after it has run, restore the database from before the release.
CREATE TABLE "con_workflow_timer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"fire_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"party_org_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"fired_at" timestamp with time zone,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contract_id" uuid NOT NULL,
	CONSTRAINT "con_workflow_timer_step_kind_level_uq" UNIQUE("tenant_id","project_id","contract_id","step_id","kind","level"),
	CONSTRAINT "con_workflow_timer_kind_valid" CHECK ("con_workflow_timer"."kind" in ('reminder', 'breach', 'escalation', 'deemed')),
	CONSTRAINT "con_workflow_timer_status_valid" CHECK ("con_workflow_timer"."status" in ('pending', 'fired', 'cancelled')),
	CONSTRAINT "con_workflow_timer_level_valid" CHECK ("con_workflow_timer"."level" >= 0)
);
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "grt_workflow_timer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"fire_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"party_org_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"fired_at" timestamp with time zone,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	CONSTRAINT "grt_workflow_timer_step_kind_level_uq" UNIQUE("tenant_id","project_id","record_type","record_id","step_id","kind","level"),
	CONSTRAINT "grt_workflow_timer_kind_valid" CHECK ("grt_workflow_timer"."kind" in ('reminder', 'breach', 'escalation', 'deemed')),
	CONSTRAINT "grt_workflow_timer_status_valid" CHECK ("grt_workflow_timer"."status" in ('pending', 'fired', 'cancelled')),
	CONSTRAINT "grt_workflow_timer_level_valid" CHECK ("grt_workflow_timer"."level" >= 0)
);
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "workflow_timer_attempt" (
	"timer_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"party_org_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"parked_at" timestamp with time zone,
	"last_error_code" text,
	CONSTRAINT "workflow_timer_attempt_pk" PRIMARY KEY("tenant_id","participant_id","timer_id"),
	CONSTRAINT "workflow_timer_attempt_attempts_valid" CHECK ("workflow_timer_attempt"."attempts" >= 0),
	CONSTRAINT "workflow_timer_attempt_error_code_valid" CHECK ("workflow_timer_attempt"."last_error_code" is null or "workflow_timer_attempt"."last_error_code" in ('NO_ACCESS', 'INSTANCE_BUSY', 'DATABASE_ERROR', 'UNEXPECTED'))
);
--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The project is part of each instance key, so that a timer written from another project gets the
-- same refusal for an instance that exists as for one that does not.
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_project_uq" UNIQUE("tenant_id","project_id","id");
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_project_uq" UNIQUE("tenant_id","project_id","id","record_type","record_id");
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_project_uq" UNIQUE("tenant_id","project_id","id","contract_id");
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD CONSTRAINT "con_workflow_timer_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD CONSTRAINT "con_workflow_timer_instance_fk" FOREIGN KEY ("tenant_id","project_id","instance_id","contract_id") REFERENCES "public"."con_workflow_instance"("tenant_id","project_id","id","contract_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" ADD CONSTRAINT "con_workflow_timer_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ADD CONSTRAINT "grt_workflow_timer_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ADD CONSTRAINT "grt_workflow_timer_instance_fk" FOREIGN KEY ("tenant_id","project_id","instance_id","record_type","record_id") REFERENCES "public"."grt_workflow_instance"("tenant_id","project_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" ADD CONSTRAINT "grt_workflow_timer_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" ADD CONSTRAINT "workflow_timer_attempt_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" ADD CONSTRAINT "workflow_timer_attempt_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "con_workflow_timer_due_idx" ON "con_workflow_timer" USING btree ("fire_at") WHERE "con_workflow_timer"."status" = 'pending';
--> statement-breakpoint
CREATE INDEX "grt_workflow_timer_due_idx" ON "grt_workflow_timer" USING btree ("fire_at") WHERE "grt_workflow_timer"."status" = 'pending';
--> statement-breakpoint
CREATE INDEX "workflow_timer_attempt_retry_idx" ON "workflow_timer_attempt" USING btree ("next_attempt_at") WHERE "workflow_timer_attempt"."next_attempt_at" is not null and "workflow_timer_attempt"."parked_at" is null;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "con_workflow_timer" AS PERMISSIVE FOR ALL TO "pm_app" USING ("con_workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "timer_due_for_tick" ON "con_workflow_timer" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("con_workflow_timer"."status" = 'pending' and "con_workflow_timer"."fire_at" <= now());
--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "con_workflow_timer" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_timer"."tenant_id" and cp.contract_id = "con_workflow_timer"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)) WITH CHECK (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_timer"."tenant_id" and cp.contract_id = "con_workflow_timer"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_workflow_timer" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "timer_due_for_tick" ON "grt_workflow_timer" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("grt_workflow_timer"."status" = 'pending' and "grt_workflow_timer"."fire_at" <= now());
--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_workflow_timer" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_timer"."tenant_id" and g.record_type = "grt_workflow_timer"."record_type" and g.record_id = "grt_workflow_timer"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_timer"."tenant_id" and g.record_type = "grt_workflow_timer"."record_type" and g.record_id = "grt_workflow_timer"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_timer_attempt" AS PERMISSIVE FOR ALL TO "pm_app" USING ("workflow_timer_attempt"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_timer_attempt"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("workflow_timer_attempt"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_timer_attempt"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "timer_own_scope" ON "workflow_timer_attempt" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("workflow_timer_attempt"."party_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "workflow_timer_attempt"."participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid) WITH CHECK ("workflow_timer_attempt"."party_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and "workflow_timer_attempt"."participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "timer_attempt_for_tick" ON "workflow_timer_attempt" AS PERMISSIVE FOR SELECT TO "pm_timer" USING (true);
--> statement-breakpoint
ALTER TABLE "workflow_timer" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP TRIGGER "workflow_timer_parent_open" ON "workflow_timer";
--> statement-breakpoint
DROP TRIGGER "workflow_timer_parent_open_on_update" ON "workflow_timer";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_class_valid";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_attempts_valid";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_status_valid";
--> statement-breakpoint
DO $$
DECLARE
  orphans bigint;
BEGIN
  SELECT count(*) INTO orphans FROM workflow_timer t
   WHERE NOT EXISTS (SELECT 1 FROM workflow_instance_all i
                      WHERE i.instance_class = t.instance_class AND i.tenant_id = t.tenant_id
                        AND i.project_id = t.project_id AND i.id = t.instance_id);
  IF orphans > 0 THEN
    RAISE EXCEPTION '% workflow timer(s) have no instance, so their contract or record is unknown', orphans
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_timer_move_needs_instance';
  END IF;
END;
$$;
--> statement-breakpoint
INSERT INTO "workflow_timer_attempt"
  (timer_id, tenant_id, project_id, party_org_id, participant_id, attempts, next_attempt_at, parked_at, last_error_code)
SELECT id, tenant_id, project_id, party_org_id, participant_id, attempts, next_attempt_at,
       CASE WHEN status = 'failed' THEN now() END,
       CASE
         WHEN last_error_code IS NULL THEN NULL
         WHEN last_error_code IN ('NO_ACCESS', 'INSTANCE_BUSY') THEN last_error_code
         WHEN last_error_code ~ '^([0-9][0-9A-Z]|F0|HV|P0|XX)[0-9A-Z]{3}$' THEN 'DATABASE_ERROR'
         ELSE 'UNEXPECTED'
       END
  FROM "workflow_timer";
--> statement-breakpoint
UPDATE "workflow_timer" SET status = 'pending' WHERE status = 'failed';
--> statement-breakpoint
INSERT INTO "grt_workflow_timer" (id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id, fired_at, row_version, created_at, record_type, record_id)
SELECT t.id, t.tenant_id, t.project_id, t.instance_id, t.step_id, t.kind, t.level, t.fire_at, t.status, t.party_org_id, t.participant_id, t.fired_at, t.row_version, t.created_at, i.record_type, i.record_id
  FROM "workflow_timer" t
  JOIN "grt_workflow_instance" i ON i.tenant_id = t.tenant_id AND i.id = t.instance_id
 WHERE t.instance_class = 'grt';
--> statement-breakpoint
INSERT INTO "con_workflow_timer" (id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id, fired_at, row_version, created_at, contract_id)
SELECT t.id, t.tenant_id, t.project_id, t.instance_id, t.step_id, t.kind, t.level, t.fire_at, t.status, t.party_org_id, t.participant_id, t.fired_at, t.row_version, t.created_at, i.contract_id
  FROM "workflow_timer" t
  JOIN "con_workflow_instance" i ON i.tenant_id = t.tenant_id AND i.id = t.instance_id
 WHERE t.instance_class = 'con';
--> statement-breakpoint
DELETE FROM "workflow_timer" WHERE instance_class <> 'wsh';
--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_instance_fk" FOREIGN KEY ("tenant_id","project_id","instance_id") REFERENCES "public"."workflow_instance"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP COLUMN "instance_class";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP COLUMN "attempts";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP COLUMN "next_attempt_at";
--> statement-breakpoint
ALTER TABLE "workflow_timer" DROP COLUMN "last_error_code";
--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_status_valid" CHECK ("workflow_timer"."status" in ('pending', 'fired', 'cancelled'));
--> statement-breakpoint
-- A writer sees every timer of its project here, so the project is all the key has to add: a timer
-- written under a step id of another project then gets the same answer as under a random one.
ALTER TABLE "workflow_timer" DROP CONSTRAINT "workflow_timer_step_kind_level_uq";
--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_step_kind_level_uq" UNIQUE("tenant_id","project_id","step_id","kind","level");
--> statement-breakpoint
-- Every timer has one bookkeeping row, made and removed with it. SECURITY INVOKER: the writer's
-- own policies apply, so a timer can only be created for the scope that is creating it.
CREATE FUNCTION "workflow_timer_bookkeeping"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.workflow_timer_attempt (timer_id, tenant_id, project_id, party_org_id, participant_id)
    VALUES (NEW.id, NEW.tenant_id, NEW.project_id, NEW.party_org_id, NEW.participant_id);
  ELSE
    DELETE FROM public.workflow_timer_attempt
     WHERE tenant_id = OLD.tenant_id AND participant_id = OLD.participant_id AND timer_id = OLD.id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- The application names a failure and nothing else: the database counts, delays and parks. So it
-- needs no read of the count or the times, which would tell a scope that lost sight of its timer
-- when that timer fell due. A null code asks for a parked timer to be tried again. The limits:
-- 8 tries, 60 seconds doubling to 1 hour.
CREATE FUNCTION "workflow_timer_attempt_count"() RETURNS trigger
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
  NEW.next_attempt_at := now() + make_interval(secs => least(60 * power(2, OLD.attempts), 3600));
  NEW.parked_at := CASE WHEN NEW.attempts >= 8 THEN now() END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "workflow_timer_attempt_count" BEFORE UPDATE ON "workflow_timer_attempt"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_attempt_count"();
--> statement-breakpoint
CREATE TRIGGER "workflow_timer_bookkeeping" AFTER INSERT OR DELETE ON "workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_bookkeeping"();
--> statement-breakpoint
CREATE TRIGGER "workflow_timer_parent_open" AFTER INSERT OR UPDATE ON "workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('workflow_instance');
--> statement-breakpoint
CREATE TRIGGER "grt_workflow_timer_bookkeeping" AFTER INSERT OR DELETE ON "grt_workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_bookkeeping"();
--> statement-breakpoint
CREATE TRIGGER "grt_workflow_timer_parent_open" AFTER INSERT OR UPDATE ON "grt_workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('grt_workflow_instance');
--> statement-breakpoint
CREATE TRIGGER "con_workflow_timer_bookkeeping" AFTER INSERT OR DELETE ON "con_workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_timer_bookkeeping"();
--> statement-breakpoint
CREATE TRIGGER "con_workflow_timer_parent_open" AFTER INSERT OR UPDATE ON "con_workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('con_workflow_instance');
--> statement-breakpoint
ALTER TABLE "workflow_timer" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "grt_workflow_timer" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "con_workflow_timer" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_timer_attempt" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON "grt_workflow_timer", "con_workflow_timer" TO "pm_app";
--> statement-breakpoint
GRANT INSERT ON "workflow_timer_attempt" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ("timer_id", "tenant_id", "project_id", "party_org_id", "participant_id") ON "workflow_timer_attempt" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "fired_at", "row_version") ON "grt_workflow_timer", "con_workflow_timer" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("last_error_code") ON "workflow_timer_attempt" TO "pm_app";
--> statement-breakpoint
GRANT SELECT ON "grt_workflow_timer", "con_workflow_timer", "workflow_timer_attempt" TO "pm_timer";
--> statement-breakpoint
-- Read path across classes (R9): the caller's own class policies apply.
CREATE VIEW "workflow_timer_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id, fired_at, row_version, created_at, NULL::uuid AS contract_id FROM "workflow_timer"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id, fired_at, row_version, created_at, NULL::uuid FROM "grt_workflow_timer"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id, fired_at, row_version, created_at, contract_id FROM "con_workflow_timer";
--> statement-breakpoint
GRANT SELECT ON "workflow_timer_all" TO "pm_app";
