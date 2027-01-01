CREATE TABLE "incident_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"case_no" smallint NOT NULL,
	"injury_class" text,
	"employer_participant_id" uuid NOT NULL,
	"employer_org_id" uuid NOT NULL,
	"trade_id" uuid,
	"lost_days" smallint DEFAULT 0 NOT NULL,
	"restricted_days" smallint DEFAULT 0 NOT NULL,
	"returned_to_work_on" date,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incident_cases_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "incident_cases_number_uq" UNIQUE("tenant_id","incident_id","case_no"),
	CONSTRAINT "incident_cases_class_valid" CHECK ("incident_cases"."injury_class" in ('first_aid', 'medical_treatment', 'restricted_work', 'lost_time', 'fatality')),
	CONSTRAINT "incident_cases_days" CHECK ("incident_cases"."lost_days" >= 0 and "incident_cases"."restricted_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "incident_cases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_class_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"case_id" uuid,
	"class_before" text,
	"class_after" text NOT NULL,
	"reason" text,
	"by_user_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "incident_class_history_after_valid" CHECK ("incident_class_history"."class_after" in ('near_miss', 'dangerous_occurrence', 'property_damage', 'environmental', 'first_aid', 'medical_treatment', 'restricted_work', 'lost_time', 'fatality')),
	CONSTRAINT "incident_class_history_change_has_reason" CHECK ("incident_class_history"."class_before" is null or length(btrim(coalesce("incident_class_history"."reason", ''))) > 0)
);
--> statement-breakpoint
ALTER TABLE "incident_class_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"status" text DEFAULT 'reported' NOT NULL,
	"class" text,
	"reported_kind" text NOT NULL,
	"occurrence_type" text,
	"potential_severity" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"discovered_at" timestamp with time zone,
	"reported_at" timestamp with time zone NOT NULL,
	"reported_by" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"reported_on_behalf_of" text,
	"location_node_id" uuid NOT NULL,
	"wbs_node_id" uuid,
	"summary" text NOT NULL,
	"summary_language" text NOT NULL,
	"work_stopped" boolean DEFAULT false NOT NULL,
	"persons_injured" smallint DEFAULT 0 NOT NULL,
	"lost_days_total" integer DEFAULT 0 NOT NULL,
	"has_cost" boolean DEFAULT false NOT NULL,
	"retain_until" date,
	"workflow_instance_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"void_reason" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incidents_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "incidents_ref_uq" UNIQUE("tenant_id","project_id","ref"),
	CONSTRAINT "incidents_status_valid" CHECK ("incidents"."status" in ('reported', 'classified', 'investigating', 'actions_open', 'closed', 'void')),
	CONSTRAINT "incidents_class_valid" CHECK ("incidents"."class" in ('near_miss', 'dangerous_occurrence', 'property_damage', 'environmental', 'first_aid', 'medical_treatment', 'restricted_work', 'lost_time', 'fatality')),
	CONSTRAINT "incidents_reported_kind_valid" CHECK ("incidents"."reported_kind" in ('injury', 'near_miss', 'property_damage', 'fire_or_explosion', 'environmental', 'other')),
	CONSTRAINT "incidents_occurrence_type_valid" CHECK ("incidents"."occurrence_type" in ('fire', 'explosion', 'structural_collapse', 'scaffold_collapse', 'crane_or_machinery_failure', 'electrical', 'gas_release', 'falling_object', 'vehicle', 'other')),
	CONSTRAINT "incidents_severity_valid" CHECK ("incidents"."potential_severity" in ('minor', 'major', 'critical')),
	CONSTRAINT "incidents_lang_valid" CHECK ("incidents"."summary_language" in ('en', 'ar')),
	CONSTRAINT "incidents_summary_length" CHECK (char_length("summary") between 1 and 2000),
	CONSTRAINT "incidents_closed_is_classified" CHECK ("incidents"."status" <> 'closed' or "incidents"."class" is not null),
	CONSTRAINT "incidents_void_has_reason" CHECK ("incidents"."status" <> 'void' or length(btrim(coalesce("incidents"."void_reason", ''))) > 0),
	CONSTRAINT "incidents_not_in_the_future" CHECK ("incidents"."occurred_at" <= "incidents"."reported_at")
);
--> statement-breakpoint
ALTER TABLE "incidents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_participant_fk" FOREIGN KEY ("tenant_id","project_id","employer_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_employer_fk" FOREIGN KEY ("tenant_id","employer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_case_fk" FOREIGN KEY ("tenant_id","project_id","case_id") REFERENCES "public"."incident_cases"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_by_fk" FOREIGN KEY ("tenant_id","by_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_location_fk" FOREIGN KEY ("tenant_id","project_id","location_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_reported_by_fk" FOREIGN KEY ("tenant_id","reported_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "incident_cases_incident_idx" ON "incident_cases" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE INDEX "incident_cases_employer_idx" ON "incident_cases" USING btree ("tenant_id","project_id","employer_org_id");
--> statement-breakpoint
CREATE INDEX "incident_cases_participant_idx" ON "incident_cases" USING btree ("tenant_id","project_id","employer_participant_id");
--> statement-breakpoint
CREATE INDEX "incident_class_history_idx" ON "incident_class_history" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE INDEX "incidents_status_idx" ON "incidents" USING btree ("tenant_id","project_id","status");
--> statement-breakpoint
CREATE INDEX "incidents_class_idx" ON "incidents" USING btree ("tenant_id","project_id","class","occurred_at");
--> statement-breakpoint
CREATE INDEX "incidents_location_idx" ON "incidents" USING btree ("tenant_id","project_id","location_node_id");
--> statement-breakpoint
CREATE INDEX "incidents_wbs_idx" ON "incidents" USING btree ("tenant_id","project_id","wbs_node_id");
--> statement-breakpoint
CREATE INDEX "incidents_owner_idx" ON "incidents" USING btree ("tenant_id","project_id","owner_org_id","status");
--> statement-breakpoint
CREATE INDEX "incidents_reported_by_idx" ON "incidents" USING btree ("tenant_id","reported_by");
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_cases" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_cases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_cases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_cases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_cases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_class_history" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_class_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_class_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_class_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_class_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incidents" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incidents"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incidents"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incidents"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incidents"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "incidents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_cases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_class_history" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The count on the event is the number of its cases, checked when the transaction ends, so that a
-- report writes both in any order. A report is never deleted, and history is never changed.
CREATE FUNCTION "incident_counts_its_cases"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	changed uuid;
BEGIN
	IF TG_TABLE_NAME = 'incidents' THEN
		changed := NEW.id;
	ELSE
		changed := NEW.incident_id;
	END IF;
	IF EXISTS (
		SELECT 1 FROM public.incidents i
		WHERE i.id = changed AND i.persons_injured <> (
			SELECT count(*) FROM public.incident_cases c WHERE c.incident_id = changed
		)
	) THEN
		RAISE EXCEPTION 'persons_injured is not the number of cases' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "incidents_count_cases" AFTER INSERT OR UPDATE ON "incidents"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "incident_counts_its_cases"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "incident_cases_counted" AFTER INSERT OR UPDATE ON "incident_cases"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "incident_counts_its_cases"();
--> statement-breakpoint
CREATE TRIGGER "incidents_bump_row_version" BEFORE UPDATE ON "incidents"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "incident_cases_bump_row_version" BEFORE UPDATE ON "incident_cases"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "incidents", "incident_cases", "incident_class_history" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "class", "occurrence_type", "potential_severity", "occurred_at", "discovered_at", "location_node_id", "wbs_node_id", "summary", "summary_language", "work_stopped", "persons_injured", "lost_days_total", "has_cost", "retain_until", "workflow_instance_id", "closed_at", "closed_by", "void_reason", "updated_by", "updated_at", "row_version") ON "incidents" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("injury_class", "trade_id", "lost_days", "restricted_days", "returned_to_work_on", "row_version") ON "incident_cases" TO "pm_app";
