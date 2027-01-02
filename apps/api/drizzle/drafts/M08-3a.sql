CREATE TABLE "incident_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"ref" text NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"description" text NOT NULL,
	"shared_description" text NOT NULL,
	"language" text NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"done_note" text,
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"returned_reason" text,
	"effectiveness_check_on" date,
	"effectiveness_result" text,
	"effectiveness_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incident_actions_seq_uq" UNIQUE("tenant_id","incident_id","seq"),
	CONSTRAINT "incident_actions_type_valid" CHECK ("incident_actions"."type" in ('immediate', 'corrective', 'preventive')),
	CONSTRAINT "incident_actions_status_valid" CHECK ("incident_actions"."status" in ('open', 'done', 'verified')),
	CONSTRAINT "incident_actions_lang_valid" CHECK ("incident_actions"."language" in ('en', 'ar')),
	CONSTRAINT "incident_actions_effectiveness_valid" CHECK ("incident_actions"."effectiveness_result" in ('effective', 'not_effective')),
	CONSTRAINT "incident_actions_done" CHECK (("incident_actions"."status" = 'open') = ("incident_actions"."done_by" is null)),
	CONSTRAINT "incident_actions_verified" CHECK (("incident_actions"."status" = 'verified') = ("incident_actions"."verified_by" is not null)),
	CONSTRAINT "incident_actions_verifier_differs" CHECK ("incident_actions"."verified_by" is null or "incident_actions"."verified_by" <> "incident_actions"."done_by"),
	CONSTRAINT "incident_actions_description_length" CHECK (char_length("description") between 1 and 1000),
	CONSTRAINT "incident_actions_shared_length" CHECK (char_length("shared_description") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "incident_actions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_authority_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"step" smallint NOT NULL,
	"pack_id" text NOT NULL,
	"pack_version" text NOT NULL,
	"source_title" text NOT NULL,
	"source_url" text NOT NULL,
	"mark" text NOT NULL,
	"recipients" text[] NOT NULL,
	"duration_amount" integer,
	"duration_unit" text,
	"trigger_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"calendar_confirmed" boolean NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"method" text,
	"reference_no" text,
	"not_required_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incident_notices_status_valid" CHECK ("incident_authority_notices"."status" in ('pending', 'sent', 'not_required', 'superseded')),
	CONSTRAINT "incident_notices_method_valid" CHECK ("incident_authority_notices"."method" in ('phone', 'website', 'app', 'service_centre', 'email', 'form', 'in_person')),
	CONSTRAINT "incident_notices_mark_valid" CHECK ("incident_authority_notices"."mark" in ('official_source_named', 'unverified')),
	CONSTRAINT "incident_notices_sent_complete" CHECK (("incident_authority_notices"."status" = 'sent') = ("incident_authority_notices"."sent_at" is not null and "incident_authority_notices"."method" is not null)),
	CONSTRAINT "incident_notices_not_required_has_reason" CHECK (case "incident_authority_notices"."status" when 'not_required' then "incident_authority_notices"."not_required_reason" is not null when 'superseded' then true else "incident_authority_notices"."not_required_reason" is null end),
	CONSTRAINT "incident_notices_text_length" CHECK (coalesce(char_length("reference_no"), 0) <= 100 and coalesce(char_length("not_required_reason"), 0) <= 500)
);
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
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
CREATE TABLE "incident_causes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"investigation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"statement" text NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "incident_causes_position_uq" UNIQUE("tenant_id","investigation_id","position"),
	CONSTRAINT "incident_causes_kind_valid" CHECK ("incident_causes"."kind" in ('immediate', 'contributing', 'root')),
	CONSTRAINT "incident_causes_category_valid" CHECK ("incident_causes"."category" in ('task_or_method', 'people_or_competence', 'equipment_or_material', 'site_conditions', 'supervision_or_planning', 'management_system', 'design', 'third_party', 'other')),
	CONSTRAINT "incident_causes_statement_length" CHECK (char_length("statement") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "incident_causes" ENABLE ROW LEVEL SECURITY;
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
	"site_emirate" text,
	"site_authority_area" text,
	"occurrence_type" text,
	"lost_days_total" integer,
	"by_user_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "incident_class_history_after_valid" CHECK ("incident_class_history"."class_after" in ('near_miss', 'dangerous_occurrence', 'property_damage', 'environmental', 'first_aid', 'medical_treatment', 'restricted_work', 'lost_time', 'fatality')),
	CONSTRAINT "incident_class_history_change_has_reason" CHECK ("incident_class_history"."class_before" is null or length(btrim(coalesce("incident_class_history"."reason", ''))) > 0)
);
--> statement-breakpoint
ALTER TABLE "incident_class_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_investigations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"investigator_user_id" uuid NOT NULL,
	"investigator_org_id" uuid NOT NULL,
	"level" text NOT NULL,
	"due_on" date NOT NULL,
	"contributor_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"method" text,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"returned_reason" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "incident_investigations_one_uq" UNIQUE("tenant_id","incident_id"),
	CONSTRAINT "incident_investigations_project_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "incident_investigations_level_valid" CHECK ("incident_investigations"."level" in ('basic', 'full')),
	CONSTRAINT "incident_investigations_method_valid" CHECK ("incident_investigations"."method" in ('five_whys', 'fishbone', 'barrier', 'other')),
	CONSTRAINT "incident_investigations_status_valid" CHECK ("incident_investigations"."status" in ('in_progress', 'submitted', 'accepted')),
	CONSTRAINT "incident_investigations_accepted" CHECK (("incident_investigations"."status" = 'accepted') = ("incident_investigations"."accepted_by" is not null))
);
--> statement-breakpoint
ALTER TABLE "incident_investigations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_medical" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"injury_nature_enc" "bytea" NOT NULL,
	"body_part_enc" "bytea",
	"treatment_level_enc" "bytea" NOT NULL,
	"treatment_notes_enc" "bytea",
	"lost_days_basis_enc" "bytea",
	"fit_to_return_on_enc" "bytea",
	"health_flag" boolean DEFAULT true NOT NULL,
	CONSTRAINT "incident_medical_case_uq" UNIQUE("tenant_id","case_id"),
	CONSTRAINT "incident_medical_is_health_data" CHECK ("incident_medical"."health_flag")
);
--> statement-breakpoint
ALTER TABLE "incident_medical" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_persons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"full_name_enc" "bytea" NOT NULL,
	"nationality_enc" "bytea",
	"contact_enc" "bytea",
	"identity_document_ref_enc" "bytea",
	CONSTRAINT "incident_persons_case_uq" UNIQUE("tenant_id","case_id")
);
--> statement-breakpoint
ALTER TABLE "incident_persons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "incident_private_access" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"principal_key" text NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_private_access_scope" CHECK ("incident_private_access"."scope" in ('identity', 'medical')),
	CONSTRAINT "incident_private_access_key" CHECK ("incident_private_access"."principal_key" ~ '^(participant|user|role):')
);
--> statement-breakpoint
ALTER TABLE "incident_private_access" ENABLE ROW LEVEL SECURITY;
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
	"shared_summary" text NOT NULL,
	"summary_language" text NOT NULL,
	"site_emirate" text,
	"site_authority_area" text,
	"work_stopped" boolean DEFAULT false NOT NULL,
	"persons_injured" smallint DEFAULT 0 NOT NULL,
	"lost_days_total" integer DEFAULT 0 NOT NULL,
	"has_cost" boolean DEFAULT false NOT NULL,
	"retain_until" date,
	"workflow_instance_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"work_resumed_at" timestamp with time zone,
	"work_resumed_by" uuid,
	"work_resumed_note" text,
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
	CONSTRAINT "incidents_shared_summary_length" CHECK (char_length("shared_summary") between 1 and 2000),
	CONSTRAINT "incidents_closed_is_classified" CHECK ("incidents"."status" <> 'closed' or "incidents"."class" is not null),
	CONSTRAINT "incidents_void_has_reason" CHECK ("incidents"."status" <> 'void' or length(btrim(coalesce("incidents"."void_reason", ''))) > 0),
	CONSTRAINT "incidents_not_in_the_future" CHECK ("incidents"."occurred_at" <= "incidents"."reported_at")
);
--> statement-breakpoint
ALTER TABLE "incidents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_actions" ADD CONSTRAINT "incident_actions_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" ADD CONSTRAINT "incident_authority_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" ADD CONSTRAINT "incident_notices_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" ADD CONSTRAINT "incident_notices_sent_by_fk" FOREIGN KEY ("tenant_id","sent_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" ADD CONSTRAINT "incident_notices_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_participant_fk" FOREIGN KEY ("tenant_id","project_id","employer_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_cases" ADD CONSTRAINT "incident_cases_employer_fk" FOREIGN KEY ("tenant_id","employer_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_causes" ADD CONSTRAINT "incident_causes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_causes" ADD CONSTRAINT "incident_causes_investigation_fk" FOREIGN KEY ("tenant_id","project_id","investigation_id") REFERENCES "public"."incident_investigations"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_case_fk" FOREIGN KEY ("tenant_id","project_id","case_id") REFERENCES "public"."incident_cases"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_class_history" ADD CONSTRAINT "incident_class_history_by_fk" FOREIGN KEY ("tenant_id","by_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_investigations" ADD CONSTRAINT "incident_investigations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_investigations" ADD CONSTRAINT "incident_investigations_incident_fk" FOREIGN KEY ("tenant_id","project_id","incident_id") REFERENCES "public"."incidents"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_investigations" ADD CONSTRAINT "incident_investigations_investigator_fk" FOREIGN KEY ("tenant_id","investigator_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_investigations" ADD CONSTRAINT "incident_investigations_company_fk" FOREIGN KEY ("tenant_id","investigator_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_medical" ADD CONSTRAINT "incident_medical_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_medical" ADD CONSTRAINT "incident_medical_case_fk" FOREIGN KEY ("tenant_id","project_id","case_id") REFERENCES "public"."incident_cases"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_medical" ADD CONSTRAINT "incident_medical_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_persons" ADD CONSTRAINT "incident_persons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_persons" ADD CONSTRAINT "incident_persons_case_fk" FOREIGN KEY ("tenant_id","project_id","case_id") REFERENCES "public"."incident_cases"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_persons" ADD CONSTRAINT "incident_persons_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_private_access" ADD CONSTRAINT "incident_private_access_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "incident_private_access" ADD CONSTRAINT "incident_private_access_case_fk" FOREIGN KEY ("tenant_id","project_id","case_id") REFERENCES "public"."incident_cases"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;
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
CREATE INDEX "incident_actions_owner_idx" ON "incident_actions" USING btree ("tenant_id","project_id","owner_org_id");
--> statement-breakpoint
CREATE INDEX "incident_actions_incident_idx" ON "incident_actions" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE INDEX "incident_notices_incident_idx" ON "incident_authority_notices" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "incident_notices_live_uq" ON "incident_authority_notices" USING btree ("tenant_id","incident_id","rule_key","step") WHERE "incident_authority_notices"."status" <> 'superseded';
--> statement-breakpoint
CREATE INDEX "incident_cases_incident_idx" ON "incident_cases" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE INDEX "incident_cases_employer_idx" ON "incident_cases" USING btree ("tenant_id","project_id","employer_org_id");
--> statement-breakpoint
CREATE INDEX "incident_cases_participant_idx" ON "incident_cases" USING btree ("tenant_id","project_id","employer_participant_id");
--> statement-breakpoint
CREATE INDEX "incident_class_history_idx" ON "incident_class_history" USING btree ("tenant_id","project_id","incident_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "incident_private_access_key_uq" ON "incident_private_access" USING btree ("tenant_id","case_id","scope","principal_key");
--> statement-breakpoint
CREATE INDEX "incident_private_access_case_idx" ON "incident_private_access" USING btree ("tenant_id","project_id","case_id");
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
CREATE POLICY "hse_definer_select" ON "participants" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("participants"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "participants"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_actions" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_actions"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_actions"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_authority_notices" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_authority_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_authority_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_authority_notices"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_authority_notices"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_cases" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_cases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_cases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_cases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_cases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "hse_definer_select" ON "incident_cases" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("incident_cases"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_cases"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_causes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_causes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_causes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_causes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_causes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_class_history" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_class_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_class_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_class_history"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_class_history"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_investigations" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_investigations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_investigations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_investigations"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_investigations"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_medical" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_medical"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_medical"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_medical"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_medical"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "incident_medical" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("incident_medical"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("incident_medical"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_access" ON "incident_medical" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from incident_private_access a where a.tenant_id = "incident_medical"."tenant_id"
  and a.incident_id = "incident_medical"."incident_id" and a.case_id = "incident_medical"."case_id"
  and a.scope = 'medical'
  and a.principal_key = any (string_to_array(nullif(current_setting('app.principal_keys', true), ''), ','))));
--> statement-breakpoint
CREATE POLICY "hse_definer_select" ON "incident_medical" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("incident_medical"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_medical"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "hse_definer_insert" ON "incident_medical" AS PERMISSIVE FOR INSERT TO "pm_hse" WITH CHECK ("incident_medical"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_medical"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_persons" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_persons"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_persons"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_persons"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_persons"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "incident_persons" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("incident_persons"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("incident_persons"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_access" ON "incident_persons" AS RESTRICTIVE FOR SELECT TO "pm_app" USING (exists (select 1 from incident_private_access a where a.tenant_id = "incident_persons"."tenant_id"
  and a.incident_id = "incident_persons"."incident_id" and a.case_id = "incident_persons"."case_id"
  and a.scope = 'identity'
  and a.principal_key = any (string_to_array(nullif(current_setting('app.principal_keys', true), ''), ','))));
--> statement-breakpoint
CREATE POLICY "hse_definer_select" ON "incident_persons" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("incident_persons"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_persons"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "hse_definer_insert" ON "incident_persons" AS PERMISSIVE FOR INSERT TO "pm_hse" WITH CHECK ("incident_persons"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_persons"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incident_private_access" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incident_private_access"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_private_access"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incident_private_access"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_private_access"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "incident_private_access" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("incident_private_access"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("incident_private_access"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_keys" ON "incident_private_access" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("incident_private_access"."principal_key" = any (string_to_array(nullif(current_setting('app.principal_keys', true), ''), ',')));
--> statement-breakpoint
CREATE POLICY "hse_definer_select" ON "incident_private_access" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("incident_private_access"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_private_access"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "hse_definer_insert" ON "incident_private_access" AS PERMISSIVE FOR INSERT TO "pm_hse" WITH CHECK ("incident_private_access"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incident_private_access"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "incidents" AS PERMISSIVE FOR ALL TO "pm_app" USING ("incidents"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incidents"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("incidents"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incidents"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "hse_definer_select" ON "incidents" AS PERMISSIVE FOR SELECT TO "pm_hse" USING ("incidents"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "incidents"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "incidents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_cases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_class_history" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_authority_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_persons" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_medical" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_private_access" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_investigations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_causes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "incident_actions" FORCE ROW LEVEL SECURITY;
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
-- A classified event has the class of its gravest case, and one that hurt nobody has no injury
-- class (design 04-hse-incidents §3.3). The service says so first; this is what cannot be bypassed.
CREATE FUNCTION "incident_class_follows_cases"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	grades constant text[] := ARRAY['first_aid','medical_treatment','restricted_work','lost_time','fatality'];
	changed uuid;
	event text;
	cases integer;
	graded integer;
	gravest integer;
BEGIN
	IF TG_TABLE_NAME = 'incidents' THEN
		changed := NEW.id;
	ELSE
		changed := NEW.incident_id;
	END IF;
	SELECT i.class INTO event FROM public.incidents i WHERE i.id = changed;
	IF event IS NULL THEN
		RETURN NULL;
	END IF;
	SELECT count(*), count(c.injury_class), max(array_position(grades, c.injury_class))
		INTO cases, graded, gravest
		FROM public.incident_cases c WHERE c.incident_id = changed;
	IF (cases = 0 AND event = ANY (grades))
		OR (cases > 0 AND (graded <> cases OR grades[gravest] IS DISTINCT FROM event)) THEN
		RAISE EXCEPTION 'the class is not the class of the gravest case' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "incidents_class_follows" AFTER INSERT OR UPDATE ON "incidents"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "incident_class_follows_cases"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "incident_cases_class_follows" AFTER INSERT OR UPDATE ON "incident_cases"
	DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "incident_class_follows_cases"();
--> statement-breakpoint
CREATE TRIGGER "incident_notices_bump_row_version" BEFORE UPDATE ON "incident_authority_notices"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "incident_authority_notices" TO "pm_app";
--> statement-breakpoint
-- The rule a notice was computed from never changes: only its answer does.
GRANT UPDATE ("status", "sent_at", "sent_by", "method", "reference_no", "not_required_reason", "decided_by", "decided_at", "updated_at", "row_version") ON "incident_authority_notices" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "incidents_bump_row_version" BEFORE UPDATE ON "incidents"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "incident_cases_bump_row_version" BEFORE UPDATE ON "incident_cases"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "incidents", "incident_cases", "incident_class_history" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("status", "class", "occurrence_type", "site_emirate", "site_authority_area", "potential_severity", "occurred_at", "discovered_at", "location_node_id", "wbs_node_id", "summary", "summary_language", "work_stopped", "persons_injured", "lost_days_total", "has_cost", "retain_until", "workflow_instance_id", "closed_at", "closed_by", "work_resumed_at", "work_resumed_by", "work_resumed_note", "void_reason", "updated_by", "updated_at", "row_version") ON "incidents" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("injury_class", "trade_id", "lost_days", "restricted_days", "returned_to_work_on", "row_version") ON "incident_cases" TO "pm_app";
--> statement-breakpoint
CREATE TRIGGER "incident_investigations_bump_row_version" BEFORE UPDATE ON "incident_investigations"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
CREATE TRIGGER "incident_actions_bump_row_version" BEFORE UPDATE ON "incident_actions"
	FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "incident_investigations", "incident_causes", "incident_actions" TO "pm_app";
--> statement-breakpoint
-- The causes are a list that is written again as a whole while the investigation is open.
GRANT DELETE ON "incident_causes" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("level", "method", "due_on", "contributor_ids", "status", "submitted_at", "submitted_by", "accepted_at", "accepted_by", "returned_reason", "updated_at", "row_version") ON "incident_investigations" TO "pm_app";
--> statement-breakpoint
-- What an action asks, of whom and by when never changes: only how far it is.
GRANT UPDATE ("status", "done_at", "done_by", "done_note", "verified_at", "verified_by", "returned_reason", "effectiveness_result", "effectiveness_by", "updated_at", "row_version") ON "incident_actions" TO "pm_app";
--> statement-breakpoint
-- The private record of an injured person (design 04-hse-incidents §3.4, RULINGS §14). The
-- application reads it under an access row and never writes it: this function does. pm_hse owns
-- no table, bypasses nothing and reaches only its transaction's tenant and project.
GRANT SELECT ON "incident_persons", "incident_medical", "incident_private_access" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "incident_persons", "incident_medical", "incident_private_access" TO "pm_hse";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "status") ON "incidents" TO "pm_hse";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "incident_id", "employer_participant_id", "employer_org_id") ON "incident_cases" TO "pm_hse";
--> statement-breakpoint
GRANT SELECT ("tenant_id", "project_id", "id", "organisation_id", "party_type", "access_mode", "status", "deleted_at") ON "participants" TO "pm_hse";
--> statement-breakpoint
-- Says that this draft changes the table (a policy), for the schema-snapshot check.
ALTER TABLE "participants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- No tenant, project, company or holder is an argument: all are read from the transaction and
-- the rows. Errors are fixed codes with no value in them. It returns the id of the row written.
CREATE FUNCTION "public"."hse_record_incident_person"(p_case_id uuid, p_mode text, p_values jsonb)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
	v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
	v_company uuid := nullif(current_setting('app.party_org_id', true), '')::uuid;
	v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
	v_keys text[] := string_to_array(coalesce(current_setting('app.principal_keys', true), ''), ',');
	v_user uuid;
	v_incident uuid;
	v_status text;
	v_employer uuid;
	v_employer_org uuid;
	v_mode text;
	v_holder uuid;
	v_holder_org uuid;
	v_contractors integer;
	v_row uuid := (p_values->>'id')::uuid;
	v_scope text;
BEGIN
	IF v_tenant IS NULL OR v_project IS NULL OR v_company IS NULL OR v_participant IS NULL THEN
		RAISE EXCEPTION 'no scope' USING ERRCODE = 'PH403';
	END IF;
	SELECT substr(k, 6)::uuid INTO v_user FROM unnest(v_keys) AS k WHERE k LIKE 'user:%' LIMIT 1;
	SELECT c.incident_id, i.status, c.employer_participant_id, c.employer_org_id
		INTO v_incident, v_status, v_employer, v_employer_org
		FROM public.incident_cases c
		JOIN public.incidents i
			ON i.tenant_id = c.tenant_id AND i.project_id = c.project_id AND i.id = c.incident_id
		WHERE c.tenant_id = v_tenant AND c.project_id = v_project AND c.id = p_case_id;
	IF v_incident IS NULL OR v_user IS NULL THEN
		RAISE EXCEPTION 'no such case' USING ERRCODE = 'PH404';
	END IF;

	SELECT p.access_mode INTO v_mode FROM public.participants p
		WHERE p.tenant_id = v_tenant AND p.project_id = v_project AND p.id = v_employer
			AND p.organisation_id = v_employer_org AND p.deleted_at IS NULL;
	IF v_mode IS NULL THEN
		RAISE EXCEPTION 'the employer does not match the case' USING ERRCODE = 'PH422';
	END IF;
	IF v_mode = 'record_only' THEN
		SELECT count(*) INTO v_contractors FROM public.participants p
			WHERE p.tenant_id = v_tenant AND p.project_id = v_project
				AND p.party_type = 'main_contractor' AND p.status = 'active' AND p.deleted_at IS NULL;
		IF v_contractors <> 1 THEN
			RAISE EXCEPTION 'no single holder' USING ERRCODE = 'PH422';
		END IF;
		SELECT p.id, p.organisation_id INTO v_holder, v_holder_org FROM public.participants p
			WHERE p.tenant_id = v_tenant AND p.project_id = v_project
				AND p.party_type = 'main_contractor' AND p.status = 'active' AND p.deleted_at IS NULL;
	ELSE
		v_holder := v_employer;
		v_holder_org := v_employer_org;
	END IF;

	-- Only the holder records it. To anybody else the case has no private record to speak of.
	IF v_company <> v_holder_org OR v_participant <> v_holder
		OR NOT ('participant:' || v_holder::text) = ANY (v_keys) THEN
		RAISE EXCEPTION 'not the holder' USING ERRCODE = 'PH404';
	END IF;
	IF v_status NOT IN ('reported', 'classified') THEN
		RAISE EXCEPTION 'the incident takes no new record' USING ERRCODE = 'PH409';
	END IF;

	IF p_mode = 'person' THEN
		v_scope := 'identity';
		INSERT INTO public.incident_persons (id, tenant_id, project_id, incident_id, case_id,
			owner_org_id, recorded_by, full_name_enc, nationality_enc, contact_enc,
			identity_document_ref_enc)
		VALUES (v_row, v_tenant, v_project, v_incident, p_case_id, v_holder_org, v_user,
			decode(p_values->>'fullName', 'base64'), decode(p_values->>'nationality', 'base64'),
			decode(p_values->>'contact', 'base64'),
			decode(p_values->>'identityDocumentRef', 'base64'));
	ELSIF p_mode = 'medical' THEN
		v_scope := 'medical';
		INSERT INTO public.incident_medical (id, tenant_id, project_id, incident_id, case_id,
			owner_org_id, recorded_by, injury_nature_enc, body_part_enc, treatment_level_enc,
			treatment_notes_enc, lost_days_basis_enc, fit_to_return_on_enc)
		VALUES (v_row, v_tenant, v_project, v_incident, p_case_id, v_holder_org, v_user,
			decode(p_values->>'injuryNature', 'base64'), decode(p_values->>'bodyPart', 'base64'),
			decode(p_values->>'treatmentLevel', 'base64'),
			decode(p_values->>'treatmentNotes', 'base64'),
			decode(p_values->>'lostDaysBasis', 'base64'),
			decode(p_values->>'fitToReturnOn', 'base64'));
	ELSE
		RAISE EXCEPTION 'unknown mode' USING ERRCODE = 'PH422';
	END IF;

	INSERT INTO public.incident_private_access (tenant_id, project_id, incident_id, case_id,
		owner_org_id, scope, principal_key, granted_by)
	VALUES (v_tenant, v_project, v_incident, p_case_id, v_holder_org, v_scope,
		'participant:' || v_holder::text, v_user);
	RETURN v_row;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."hse_record_incident_person"(uuid, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."hse_record_incident_person"(uuid, text, jsonb) TO "pm_app";
--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_hse";
--> statement-breakpoint
ALTER FUNCTION "public"."hse_record_incident_person"(uuid, text, jsonb) OWNER TO "pm_hse";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_hse";
