-- M14-1a (part 1, tender design T-0): the project stage and its append-only history.
-- Restore: drop the triggers and their functions, drop project_stage_transitions and
-- project_early_works, drop projects.stage. Only that history is lost; no table refers to them.
-- Existing projects start at 'appointment' and are moved one step at a time.
CREATE TABLE "project_early_works" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"evidence_kind" text NOT NULL,
	"evidence_id" uuid NOT NULL,
	"marked_by" uuid NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_early_works_pk" PRIMARY KEY("tenant_id","project_id"),
	CONSTRAINT "project_early_works_evidence_kind_valid" CHECK ("project_early_works"."evidence_kind" ~ '^[a-z][a-z_]{1,39}$')
);
--> statement-breakpoint
ALTER TABLE "project_early_works" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_early_works" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_stage_transitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"from_stage" text NOT NULL,
	"to_stage" text NOT NULL,
	"reason_code" text NOT NULL,
	"reason" text,
	"evidence_kind" text NOT NULL,
	"evidence_id" uuid NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_stage_transitions_from_valid" CHECK ("project_stage_transitions"."from_stage" in ('appointment', 'design', 'tender', 'award', 'construction', 'handover')),
	CONSTRAINT "project_stage_transitions_to_valid" CHECK ("project_stage_transitions"."to_stage" in ('appointment', 'design', 'tender', 'award', 'construction', 'handover')),
	CONSTRAINT "project_stage_transitions_reason_code_valid" CHECK ("project_stage_transitions"."reason_code" in ('guard_met', 'reopened', 'opening')),
	CONSTRAINT "project_stage_transitions_move_legal" CHECK (("project_stage_transitions"."from_stage", "project_stage_transitions"."to_stage", "project_stage_transitions"."reason_code") in (('appointment', 'design', 'guard_met'), ('design', 'tender', 'guard_met'), ('tender', 'award', 'guard_met'), ('award', 'construction', 'guard_met'), ('construction', 'handover', 'guard_met'), ('tender', 'design', 'reopened')) or ("project_stage_transitions"."from_stage" = 'appointment' and "project_stage_transitions"."to_stage" <> 'appointment' and "project_stage_transitions"."reason_code" = 'opening')),
	CONSTRAINT "project_stage_transitions_reason_required" CHECK ("project_stage_transitions"."reason_code" = 'guard_met' or length(btrim(coalesce("project_stage_transitions"."reason", ''))) > 0),
	CONSTRAINT "project_stage_transitions_reason_length" CHECK ("project_stage_transitions"."reason" is null or char_length("project_stage_transitions"."reason") <= 500),
	CONSTRAINT "project_stage_transitions_evidence_kind_valid" CHECK ("project_stage_transitions"."evidence_kind" ~ '^[a-z][a-z_]{1,39}$')
);
--> statement-breakpoint
ALTER TABLE "project_stage_transitions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "project_stage_transitions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "stage" text DEFAULT 'appointment' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_early_works" ADD CONSTRAINT "project_early_works_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_early_works" ADD CONSTRAINT "project_early_works_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_transitions" ADD CONSTRAINT "project_stage_transitions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_transitions" ADD CONSTRAINT "project_stage_transitions_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_stage_transitions_project_idx" ON "project_stage_transitions" USING btree ("tenant_id","project_id","changed_at");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_stage_valid" CHECK ("projects"."stage" in ('appointment', 'design', 'tender', 'award', 'construction', 'handover'));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "project_early_works" AS PERMISSIVE FOR ALL TO "pm_app" USING ("project_early_works"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_early_works"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("project_early_works"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_early_works"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "project_stage_transitions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("project_stage_transitions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_stage_transitions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("project_stage_transitions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "project_stage_transitions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "project_stage_transitions" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "project_early_works" TO "pm_app";
--> statement-breakpoint
CREATE FUNCTION "pm_project_early_works_stamp"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
	NEW.marked_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint
-- Inserting a transition is the only way to move a stage. It takes the project's row lock, so two
-- moves cannot both start from the same stage, and it sets the time itself. The lock is NO KEY
-- UPDATE: a transaction that has inserted a child of the project holds KEY SHARE on the row, and
-- FOR UPDATE would deadlock with it.
CREATE FUNCTION "pm_project_stage_move"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
	current_stage text;
BEGIN
	SELECT stage INTO current_stage FROM public.projects
		WHERE tenant_id = NEW.tenant_id AND id = NEW.project_id FOR NO KEY UPDATE;
	IF current_stage IS DISTINCT FROM NEW.from_stage THEN
		RAISE EXCEPTION 'the project is not at the stage this move starts from'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_transitions_from_current';
	END IF;
	NEW.changed_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_project_stage_apply"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
	UPDATE public.projects SET stage = NEW.to_stage
		WHERE tenant_id = NEW.tenant_id AND id = NEW.project_id;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_project_stage_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.stage <> 'appointment' THEN
			RAISE EXCEPTION 'a new project starts at appointment'
				USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_stage_starts_at_appointment';
		END IF;
	ELSIF NEW.stage IS DISTINCT FROM OLD.stage AND (
		-- Depth 1 is a direct update. The log row of this transaction must match as well.
		pg_trigger_depth() < 2 OR NOT EXISTS (
			SELECT 1 FROM public.project_stage_transitions t
			WHERE t.tenant_id = NEW.tenant_id AND t.project_id = NEW.id AND t.changed_at = now()
				AND t.from_stage = OLD.stage AND t.to_stage = NEW.stage
		)
	) THEN
		RAISE EXCEPTION 'the stage moves only through project_stage_transitions'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_stage_moves_by_log';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION "pm_project_stage_log_frozen"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
	RAISE EXCEPTION 'the stage history is append-only'
		USING ERRCODE = 'check_violation', CONSTRAINT = 'project_stage_transitions_append_only';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "project_stage_transitions_move" BEFORE INSERT ON "project_stage_transitions"
FOR EACH ROW EXECUTE FUNCTION "pm_project_stage_move"();
--> statement-breakpoint
CREATE TRIGGER "project_stage_transitions_apply" AFTER INSERT ON "project_stage_transitions"
FOR EACH ROW EXECUTE FUNCTION "pm_project_stage_apply"();
--> statement-breakpoint
CREATE TRIGGER "project_stage_transitions_frozen" BEFORE UPDATE OR DELETE ON "project_stage_transitions"
FOR EACH ROW EXECUTE FUNCTION "pm_project_stage_log_frozen"();
--> statement-breakpoint
CREATE TRIGGER "projects_stage_guard" BEFORE INSERT OR UPDATE ON "projects"
FOR EACH ROW EXECUTE FUNCTION "pm_project_stage_guard"();
--> statement-breakpoint
CREATE TRIGGER "project_early_works_stamp" BEFORE INSERT ON "project_early_works"
FOR EACH ROW EXECUTE FUNCTION "pm_project_early_works_stamp"();
--> statement-breakpoint
CREATE TRIGGER "project_early_works_frozen" BEFORE UPDATE OR DELETE ON "project_early_works"
FOR EACH ROW EXECUTE FUNCTION "pm_project_stage_log_frozen"();
