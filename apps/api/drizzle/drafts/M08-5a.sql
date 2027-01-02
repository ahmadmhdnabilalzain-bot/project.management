-- M08-5a: the emergency contact tree (design docs/design/emergency-contact-tree.md, slices EM1 and EM2).
-- Three new WSH tables and nothing else. To take it back before data is written:
-- DROP TABLE emergency_entries, emergency_external_contacts, emergency_plans;
CREATE TABLE "emergency_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"emergency_kind" text NOT NULL,
	"call_order" integer NOT NULL,
	"entry_kind" text NOT NULL,
	"label_en" text,
	"label_ar" text,
	"position_id" uuid,
	"participant_id" uuid,
	"contact_name" text,
	"external_id" uuid,
	"phone" text,
	"phone_basis" text,
	"instruction_en" text,
	"instruction_ar" text,
	"show_name_on_kiosk" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"retired_reason" text,
	CONSTRAINT "emergency_entries_kind_valid" CHECK ("emergency_entries"."emergency_kind" in ('fire', 'injury', 'collapse', 'utility_strike', 'security')),
	CONSTRAINT "emergency_entries_entry_kind_valid" CHECK ("emergency_entries"."entry_kind" in ('position', 'named_contact', 'external')),
	CONSTRAINT "emergency_entries_status_valid" CHECK ("emergency_entries"."status" in ('suggested', 'active', 'retired')),
	CONSTRAINT "emergency_entries_basis_valid" CHECK ("emergency_entries"."phone_basis" in ('site_issued', 'work')),
	CONSTRAINT "emergency_entries_phone_format" CHECK ("emergency_entries"."phone" ~ '^\+?[0-9]{3,15}$'),
	CONSTRAINT "emergency_entries_label_present" CHECK ("emergency_entries"."label_en" is not null or "emergency_entries"."label_ar" is not null),
	CONSTRAINT "emergency_entries_fields_fit_kind" CHECK (case "emergency_entries"."entry_kind"
        when 'position' then "emergency_entries"."position_id" is not null and "emergency_entries"."phone" is not null and "emergency_entries"."phone_basis" is not null and num_nonnulls("emergency_entries"."participant_id", "emergency_entries"."contact_name", "emergency_entries"."external_id") = 0
        when 'named_contact' then "emergency_entries"."participant_id" is not null and "emergency_entries"."contact_name" is not null and "emergency_entries"."phone" is not null and "emergency_entries"."phone_basis" is not null and num_nonnulls("emergency_entries"."position_id", "emergency_entries"."external_id") = 0
        else "emergency_entries"."external_id" is not null and num_nonnulls("emergency_entries"."position_id", "emergency_entries"."participant_id", "emergency_entries"."contact_name", "emergency_entries"."phone", "emergency_entries"."phone_basis") = 0
      end)
);
--> statement-breakpoint
ALTER TABLE "emergency_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emergency_entries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "emergency_external_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"service_kind" text NOT NULL,
	"label_en" text,
	"label_ar" text,
	"public_number_code" text,
	"phone" text,
	"address_en" text,
	"address_ar" text,
	"source_url" text,
	"source_checked_on" date,
	"verification" text DEFAULT 'unverified' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"retired_reason" text,
	CONSTRAINT "emergency_external_contacts_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "emergency_external_contacts_kind_valid" CHECK ("emergency_external_contacts"."service_kind" in ('police', 'ambulance', 'civil_defence', 'hospital', 'clinic', 'utility', 'security', 'other')),
	CONSTRAINT "emergency_external_contacts_code_valid" CHECK ("emergency_external_contacts"."public_number_code" in ('uae_police', 'uae_ambulance', 'uae_civil_defence')),
	CONSTRAINT "emergency_external_contacts_one_number" CHECK (("emergency_external_contacts"."public_number_code" is null) <> ("emergency_external_contacts"."phone" is null)),
	CONSTRAINT "emergency_external_contacts_phone_format" CHECK ("emergency_external_contacts"."phone" ~ '^\+?[0-9]{3,15}$'),
	CONSTRAINT "emergency_external_contacts_verification_valid" CHECK ("emergency_external_contacts"."verification" in ('verified', 'unverified', 'tenant_entered')),
	CONSTRAINT "emergency_external_contacts_verified_source" CHECK ("emergency_external_contacts"."verification" <> 'verified' or ("emergency_external_contacts"."source_url" is not null and "emergency_external_contacts"."source_checked_on" is not null)),
	CONSTRAINT "emergency_external_contacts_status_valid" CHECK ("emergency_external_contacts"."status" in ('active', 'retired'))
);
--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "emergency_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"next_review_on" date,
	"changed_since_confirmation" boolean DEFAULT false NOT NULL,
	"site_address_en" text,
	"site_address_ar" text,
	"site_gate_note" text,
	CONSTRAINT "emergency_plans_project_uq" UNIQUE("tenant_id","project_id"),
	CONSTRAINT "emergency_plans_status_valid" CHECK ("emergency_plans"."status" in ('draft', 'confirmed')),
	CONSTRAINT "emergency_plans_confirmation_whole" CHECK (("emergency_plans"."status" = 'confirmed') = ("emergency_plans"."confirmed_at" is not null and "emergency_plans"."confirmed_by" is not null and "emergency_plans"."next_review_on" is not null))
);
--> statement-breakpoint
ALTER TABLE "emergency_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emergency_plans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_position_fk" FOREIGN KEY ("tenant_id","project_id","position_id") REFERENCES "public"."project_position"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_participant_fk" FOREIGN KEY ("tenant_id","project_id","participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_entries" ADD CONSTRAINT "emergency_entries_external_fk" FOREIGN KEY ("tenant_id","project_id","external_id") REFERENCES "public"."emergency_external_contacts"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" ADD CONSTRAINT "emergency_external_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" ADD CONSTRAINT "emergency_external_contacts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" ADD CONSTRAINT "emergency_external_contacts_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_external_contacts" ADD CONSTRAINT "emergency_external_contacts_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_plans" ADD CONSTRAINT "emergency_plans_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_plans" ADD CONSTRAINT "emergency_plans_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_plans" ADD CONSTRAINT "emergency_plans_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_plans" ADD CONSTRAINT "emergency_plans_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "emergency_entries_order_uq" ON "emergency_entries" USING btree ("tenant_id","project_id","emergency_kind","call_order") WHERE "emergency_entries"."status" <> 'retired';--> statement-breakpoint
CREATE INDEX "emergency_external_contacts_idx" ON "emergency_external_contacts" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "emergency_entries" AS PERMISSIVE FOR ALL TO "pm_app" USING ("emergency_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("emergency_entries"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_entries"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "emergency_external_contacts" AS PERMISSIVE FOR ALL TO "pm_app" USING ("emergency_external_contacts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_external_contacts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("emergency_external_contacts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_external_contacts"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "emergency_plans" AS PERMISSIVE FOR ALL TO "pm_app" USING ("emergency_plans"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_plans"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("emergency_plans"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "emergency_plans"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
-- A line and a service are retired, never removed: no DELETE.
GRANT SELECT, INSERT ON "emergency_plans", "emergency_entries", "emergency_external_contacts" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "confirmed_at", "confirmed_by", "next_review_on", "changed_since_confirmation", "site_address_en", "site_address_ar", "site_gate_note", "updated_by", "updated_at", "row_version") ON "emergency_plans" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("call_order", "entry_kind", "label_en", "label_ar", "position_id", "participant_id", "contact_name", "external_id", "phone", "phone_basis", "instruction_en", "instruction_ar", "show_name_on_kiosk", "status", "retired_reason", "updated_by", "updated_at", "row_version") ON "emergency_entries" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("service_kind", "label_en", "label_ar", "public_number_code", "phone", "address_en", "address_ar", "source_url", "source_checked_on", "verification", "status", "retired_reason", "updated_by", "updated_at", "row_version") ON "emergency_external_contacts" TO "pm_app";
