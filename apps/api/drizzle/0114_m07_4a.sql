-- M07-4a: non-conformance reports (design 04-quality §2.6). Generated from schema/ncrs.ts, then
-- the grants and triggers. Restore: before any report is issued, drop the two tables and the
-- functions below; after one is issued, restore the pre-migration backup.
CREATE TABLE "ncr_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ncr_id" uuid NOT NULL,
	"cycle_no" integer NOT NULL,
	"capa_ref" text NOT NULL,
	"root_cause_category" text NOT NULL,
	"root_cause_narrative" text NOT NULL,
	"proposed_disposition" text NOT NULL,
	"corrective_action" text NOT NULL,
	"preventive_action" text NOT NULL,
	"action_due_on" date NOT NULL,
	"lang" text NOT NULL,
	"submitted_by" uuid NOT NULL,
	"submitted_org_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"decision" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	CONSTRAINT "ncr_responses_cycle_uq" UNIQUE("tenant_id","project_id","ncr_id","cycle_no"),
	CONSTRAINT "ncr_responses_capa_ref_uq" UNIQUE("tenant_id","project_id","capa_ref"),
	CONSTRAINT "ncr_responses_category_valid" CHECK ("ncr_responses"."root_cause_category" in ('material', 'method', 'workmanship', 'design', 'supervision', 'equipment', 'environment', 'documentation')),
	CONSTRAINT "ncr_responses_disposition_valid" CHECK ("ncr_responses"."proposed_disposition" in ('rework', 'use_as_is', 'repair', 'reject')),
	CONSTRAINT "ncr_responses_lang_valid" CHECK ("ncr_responses"."lang" in ('en', 'ar')),
	CONSTRAINT "ncr_responses_decision_valid" CHECK ("ncr_responses"."decision" in ('accepted', 'rejected')),
	CONSTRAINT "ncr_responses_narrative_present" CHECK (length(btrim("ncr_responses"."root_cause_narrative")) >= 10),
	CONSTRAINT "ncr_responses_not_own_work" CHECK ("ncr_responses"."decided_by" is null or "ncr_responses"."decided_by" <> "ncr_responses"."submitted_by")
);
--> statement-breakpoint
ALTER TABLE "ncr_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ncrs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_kind" text NOT NULL,
	"source_request_id" uuid,
	"discipline_code" text NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"description" text NOT NULL,
	"lang" text NOT NULL,
	"wbs_node_id" uuid,
	"location_node_id" uuid NOT NULL,
	"causes_delay" boolean DEFAULT false NOT NULL,
	"delay_days_estimate" smallint,
	"affected_wbs_node_id" uuid,
	"affected_location_node_id" uuid,
	"responsible_org_id" uuid NOT NULL,
	"responding_org_id" uuid,
	"issuer_org_id" uuid NOT NULL,
	"reviewer_org_id" uuid NOT NULL,
	"raised_by" uuid NOT NULL,
	"disposition" text,
	"due_at" timestamp with time zone,
	"workflow_instance_id" uuid,
	"issued_at" timestamp with time zone,
	"void_reason" text,
	"rectified_at" timestamp with time zone,
	"rectification_note" text,
	"reinspection_request_id" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"effectiveness_checked_by" uuid,
	"effectiveness_checked_at" timestamp with time zone,
	"effectiveness_note" text,
	"cost_state" text DEFAULT 'not_assessed' NOT NULL,
	"has_cost" boolean DEFAULT false NOT NULL,
	"no_contract_basis" text,
	"no_contract_reason" text,
	"cost_decided_by" uuid,
	"cost_decided_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ncrs_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "ncrs_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "ncrs_status_valid" CHECK ("ncrs"."status" in ('draft', 'issued', 'acknowledged', 'rca_proposed', 'accepted', 'rectified', 're_inspection', 'closed', 'effectiveness_checked', 'void')),
	CONSTRAINT "ncrs_source_valid" CHECK ("ncrs"."source_kind" in ('wir', 'audit', 'observation')),
	CONSTRAINT "ncrs_severity_valid" CHECK ("ncrs"."severity" in ('minor', 'major', 'critical')),
	CONSTRAINT "ncrs_lang_valid" CHECK ("ncrs"."lang" in ('en', 'ar')),
	CONSTRAINT "ncrs_disposition_valid" CHECK ("ncrs"."disposition" in ('rework', 'use_as_is', 'repair', 'reject')),
	CONSTRAINT "ncrs_cost_state_valid" CHECK ("ncrs"."cost_state" in ('not_assessed', 'none', 'pending_decision', 'decided')),
	CONSTRAINT "ncrs_description_present" CHECK (length(btrim("ncrs"."description")) > 0),
	CONSTRAINT "ncrs_delay_days_positive" CHECK ("ncrs"."delay_days_estimate" >= 0),
	CONSTRAINT "ncrs_delay_named" CHECK (not "ncrs"."causes_delay" or ("ncrs"."affected_wbs_node_id" is not null and "ncrs"."affected_location_node_id" is not null)),
	CONSTRAINT "ncrs_issued_complete" CHECK ("ncrs"."status" = 'draft' or ("ncrs"."issued_at" is not null and "ncrs"."responding_org_id" is not null and "ncrs"."due_at" is not null and "ncrs"."cost_state" <> 'not_assessed')),
	CONSTRAINT "ncrs_closed_decided" CHECK ("ncrs"."status" not in ('closed', 'effectiveness_checked') or "ncrs"."cost_state" in ('none', 'decided')),
	CONSTRAINT "ncrs_closer_not_raiser" CHECK ("ncrs"."closed_by" is null or "ncrs"."closed_by" <> "ncrs"."raised_by"),
	CONSTRAINT "ncrs_has_cost_decided" CHECK (not "ncrs"."has_cost" or "ncrs"."cost_state" = 'decided'),
	CONSTRAINT "ncrs_basis_valid" CHECK ("ncrs"."no_contract_basis" in ('rework_at_own_cost', 'accepted_as_is', 'rejected')),
	CONSTRAINT "ncrs_basis_decided" CHECK ("ncrs"."no_contract_basis" is null or ("ncrs"."cost_state" = 'decided' and not "ncrs"."has_cost")),
	CONSTRAINT "ncrs_basis_reason" CHECK (("ncrs"."no_contract_basis" is null) = ("ncrs"."no_contract_reason" is null)),
	CONSTRAINT "ncrs_decided_by_present" CHECK ("ncrs"."cost_state" <> 'decided' or "ncrs"."cost_decided_by" is not null),
	CONSTRAINT "ncrs_decided_pair" CHECK (("ncrs"."cost_decided_by" is null) = ("ncrs"."cost_decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "ncrs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ncr_responses" ADD CONSTRAINT "ncr_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_responses" ADD CONSTRAINT "ncr_responses_ncr_fk" FOREIGN KEY ("tenant_id","project_id","ncr_id") REFERENCES "public"."ncrs"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_responses" ADD CONSTRAINT "ncr_responses_org_fk" FOREIGN KEY ("tenant_id","submitted_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_responses" ADD CONSTRAINT "ncr_responses_submitter_fk" FOREIGN KEY ("tenant_id","submitted_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_responses" ADD CONSTRAINT "ncr_responses_decider_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_responsible_fk" FOREIGN KEY ("tenant_id","responsible_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_responding_fk" FOREIGN KEY ("tenant_id","responding_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_issuer_fk" FOREIGN KEY ("tenant_id","issuer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_reviewer_fk" FOREIGN KEY ("tenant_id","reviewer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_affected_location_fk" FOREIGN KEY ("tenant_id","project_id","affected_location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_affected_wbs_fk" FOREIGN KEY ("tenant_id","project_id","affected_wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_source_request_fk" FOREIGN KEY ("tenant_id","project_id","source_request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_reinspection_request_fk" FOREIGN KEY ("tenant_id","project_id","reinspection_request_id") REFERENCES "public"."inspection_requests"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_raiser_fk" FOREIGN KEY ("tenant_id","raised_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_closer_fk" FOREIGN KEY ("tenant_id","closed_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_effectiveness_fk" FOREIGN KEY ("tenant_id","effectiveness_checked_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_cost_decider_fk" FOREIGN KEY ("tenant_id","cost_decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ncrs_list_idx" ON "ncrs" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "ncrs_status_idx" ON "ncrs" USING btree ("tenant_id","project_id","status","severity");--> statement-breakpoint
CREATE INDEX "ncrs_responding_idx" ON "ncrs" USING btree ("tenant_id","project_id","responding_org_id","status");--> statement-breakpoint
CREATE INDEX "ncrs_source_idx" ON "ncrs" USING btree ("tenant_id","project_id","source_request_id");--> statement-breakpoint
CREATE INDEX "ncrs_reinspection_idx" ON "ncrs" USING btree ("tenant_id","project_id","reinspection_request_id");--> statement-breakpoint
CREATE INDEX "ncrs_location_idx" ON "ncrs" USING btree ("tenant_id","project_id","location_node_id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ncr_responses" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ncr_responses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_responses"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ncr_responses"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncr_responses"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "ncrs" AS PERMISSIVE FOR ALL TO "pm_app" USING ("ncrs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncrs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("ncrs"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "ncrs"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "ncrs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ncr_responses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A closed or withdrawn report does not change, apart from its effectiveness check.
CREATE FUNCTION "ncr_history_ends_at_close"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.ncrs n
		 WHERE n.tenant_id = NEW.tenant_id AND n.id = NEW.ncr_id
		   AND n.status IN ('closed', 'effectiveness_checked', 'void')
	) THEN
		RAISE EXCEPTION 'a finished report takes no further round' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "ncr_responses_open_report" BEFORE INSERT ON "ncr_responses"
	FOR EACH ROW EXECUTE FUNCTION "ncr_history_ends_at_close"();--> statement-breakpoint
CREATE FUNCTION "ncr_closed_is_final"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.status IN ('void', 'effectiveness_checked') THEN
		RAISE EXCEPTION 'a finished non-conformance report cannot change' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.status = 'closed' AND (
		NEW.status <> 'effectiveness_checked'
		OR (to_jsonb(NEW) - '{status,effectiveness_checked_by,effectiveness_checked_at,effectiveness_note,updated_by,updated_at,row_version}'::text[])
			IS DISTINCT FROM
			(to_jsonb(OLD) - '{status,effectiveness_checked_by,effectiveness_checked_at,effectiveness_note,updated_by,updated_at,row_version}'::text[])
	) THEN
		RAISE EXCEPTION 'a closed non-conformance report cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ncrs_closed_final" BEFORE UPDATE ON "ncrs"
	FOR EACH ROW EXECUTE FUNCTION "ncr_closed_is_final"();
--> statement-breakpoint
-- A decided round is history.
CREATE FUNCTION "ncr_decision_is_final"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD.decision IS NOT NULL THEN
		RAISE EXCEPTION 'a decided round cannot change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ncr_responses_decision_final" BEFORE UPDATE ON "ncr_responses"
	FOR EACH ROW EXECUTE FUNCTION "ncr_decision_is_final"();
--> statement-breakpoint
CREATE TRIGGER "ncrs_bump_row_version" BEFORE UPDATE ON "ncrs"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "ncrs" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "discipline_code", "category", "severity", "description", "lang", "wbs_node_id", "location_node_id", "causes_delay", "delay_days_estimate", "affected_wbs_node_id", "affected_location_node_id", "responsible_org_id", "responding_org_id", "reviewer_org_id", "disposition", "due_at", "workflow_instance_id", "issued_at", "void_reason", "rectified_at", "rectification_note", "reinspection_request_id", "closed_by", "closed_at", "effectiveness_checked_by", "effectiveness_checked_at", "effectiveness_note", "cost_state", "has_cost", "no_contract_basis", "no_contract_reason", "cost_decided_by", "cost_decided_at", "updated_by", "updated_at", "row_version") ON "ncrs" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "ncr_responses" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("decision", "decided_by", "decided_at", "decision_comment") ON "ncr_responses" TO "pm_app";
