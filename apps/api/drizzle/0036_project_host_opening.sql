-- M14-1a follow-up (tender design section 2.1): the host mark, and the opening after G1.
-- Restore: drop the trigger and pm_participant_host_fixed, then the column (its check and index go
-- with it), and put back the move check and pm_project_stage_move of M14-1a. No history is lost.
ALTER TABLE "participants" ADD COLUMN "is_host" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "participants_project_host_unique" ON "participants" USING btree ("tenant_id","project_id") WHERE "participants"."is_host";--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_host_party_type" CHECK (not "participants"."is_host" or "participants"."party_type" in ('developer', 'pmc', 'lead_consultant', 'mep_consultant'));--> statement-breakpoint
CREATE FUNCTION "pm_participant_host_fixed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
	IF NEW.is_host IS DISTINCT FROM OLD.is_host THEN
		RAISE EXCEPTION 'the host mark is set when the participant is created and never changes'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'participants_host_is_fixed';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "participants_host_fixed" BEFORE UPDATE ON "participants"
FOR EACH ROW EXECUTE FUNCTION "pm_participant_host_fixed"();
--> statement-breakpoint
ALTER TABLE "project_stage_transitions" DROP CONSTRAINT "project_stage_transitions_move_legal";--> statement-breakpoint
ALTER TABLE "project_stage_transitions" ADD CONSTRAINT "project_stage_transitions_move_legal" CHECK (("project_stage_transitions"."from_stage", "project_stage_transitions"."to_stage", "project_stage_transitions"."reason_code") in (('appointment', 'design', 'guard_met'), ('design', 'tender', 'guard_met'), ('tender', 'award', 'guard_met'), ('award', 'construction', 'guard_met'), ('construction', 'handover', 'guard_met'), ('tender', 'design', 'reopened')) or ("project_stage_transitions"."from_stage" = 'appointment' and "project_stage_transitions"."to_stage" <> 'appointment' and "project_stage_transitions"."reason_code" = 'opening') or ("project_stage_transitions"."from_stage" = 'design' and "project_stage_transitions"."to_stage" in ('tender', 'award', 'construction', 'handover') and "project_stage_transitions"."reason_code" = 'opening'));--> statement-breakpoint
-- As in M14-1a, and: an opening from design only where the whole history is the G1 move. The
-- project row lock is taken first, so no other move can be added between the count and the insert.
CREATE OR REPLACE FUNCTION "pm_project_stage_move"() RETURNS trigger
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
	IF NEW.reason_code = 'opening' AND NEW.from_stage = 'design' AND NOT (
		SELECT count(*) = 1 AND bool_and(
			t.from_stage = 'appointment' AND t.reason_code = 'guard_met'
				AND t.evidence_kind = 'participant'
		)
		FROM public.project_stage_transitions t
		WHERE t.tenant_id = NEW.tenant_id AND t.project_id = NEW.project_id
	) THEN
		RAISE EXCEPTION 'from design a project is opened only straight after its consultant joined'
			USING ERRCODE = 'check_violation',
				CONSTRAINT = 'project_stage_transitions_opening_first';
	END IF;
	NEW.changed_at := now();
	RETURN NEW;
END
$$;
