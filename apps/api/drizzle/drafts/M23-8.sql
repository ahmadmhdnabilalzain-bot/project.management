-- M23-8 (U-106): approval of a subcontractor or supplier, a kind of submittal. Number after M02-6a.
-- Restore: before the first row of the kind, in one transaction: drop the seven columns below,
-- restore `submittal_revision_is_evidence()` of M02-6a and put back the former kind list.
ALTER TABLE "submittal_revisions" ADD COLUMN "proposed_as" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "company_name" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "trade_licence_no" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "company_classification" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "approved_activities" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "company_references" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD COLUMN "municipality_note" text;--> statement-breakpoint
ALTER TABLE "submittal_revisions" ADD CONSTRAINT "submittal_revisions_proposed_as_valid" CHECK ("submittal_revisions"."proposed_as" in ('subcontractor', 'supplier'));--> statement-breakpoint
ALTER TABLE "submittals" DROP CONSTRAINT "submittals_kind_valid";--> statement-breakpoint
ALTER TABLE "submittals" ADD CONSTRAINT "submittals_kind_valid" CHECK ("submittals"."kind" in ('mas', 'shop_drawing', 'method_statement', 'rams', 'drawing', 'specification', 'material_sample', 'party_approval'));--> statement-breakpoint
-- The proposed company is part of what was decided on.
CREATE OR REPLACE FUNCTION "submittal_revision_is_evidence"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_recall boolean := NEW.state = 'draft' AND OLD.state IN ('submitted', 'in_review');
BEGIN
	IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id
		OR NEW.submittal_id IS DISTINCT FROM OLD.submittal_id
		OR NEW.revision_no IS DISTINCT FROM OLD.revision_no THEN
		RAISE EXCEPTION 'a revision stays with its submittal, owner and number' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.state = 'draft' THEN
		RETURN NEW;
	END IF;
	IF NEW.state = 'draft' AND NOT v_recall THEN
		RAISE EXCEPTION 'only a recall returns a revision to draft' USING ERRCODE = 'check_violation';
	END IF;
	IF ROW(NEW.title_en, NEW.title_ar, NEW.spec_section, NEW.country_of_origin, NEW.drawing_ref,
			NEW.discipline_code, NEW.wbs_node_id, NEW.location_node_id, NEW.subcontractor_org_id,
			NEW.activity_node_id, NEW.spec_section_id, NEW.sample_description, NEW.proposed_as,
			NEW.company_name, NEW.trade_licence_no, NEW.company_classification,
			NEW.approved_activities, NEW.company_references, NEW.municipality_note)
		IS DISTINCT FROM ROW(OLD.title_en, OLD.title_ar, OLD.spec_section, OLD.country_of_origin,
			OLD.drawing_ref, OLD.discipline_code, OLD.wbs_node_id, OLD.location_node_id,
			OLD.subcontractor_org_id, OLD.activity_node_id, OLD.spec_section_id,
			OLD.sample_description, OLD.proposed_as,
			OLD.company_name, OLD.trade_licence_no, OLD.company_classification,
			OLD.approved_activities, OLD.company_references, OLD.municipality_note) THEN
		RAISE EXCEPTION 'the content of a submitted revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF v_recall THEN
		IF NEW.submitted_at IS NOT NULL OR NEW.workflow_instance_id IS NOT NULL THEN
			RAISE EXCEPTION 'a recall clears the submission' USING ERRCODE = 'check_violation';
		END IF;
	ELSIF ROW(NEW.submitted_at, NEW.workflow_instance_id, NEW.workflow_cycle)
		IS DISTINCT FROM ROW(OLD.submitted_at, OLD.workflow_instance_id, OLD.workflow_cycle) THEN
		RAISE EXCEPTION 'the submission of a revision cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
