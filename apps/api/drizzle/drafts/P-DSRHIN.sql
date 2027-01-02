CREATE TABLE "dsr_hindrances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"client_id" uuid,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"lang" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone,
	"hours_lost" numeric(4, 1),
	"crew_idle_count" integer DEFAULT 0 NOT NULL,
	"cause_class" text NOT NULL,
	"neutral_cause" text,
	"cause_authority_kind" text,
	"weather_event" text,
	"location_id" uuid,
	"trade_codes" text[] DEFAULT '{}' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "dsr_hindrances_category_valid" CHECK ("dsr_hindrances"."category" in ('access', 'information', 'material', 'authority', 'weather', 'third_party', 'employer_instruction')),
	CONSTRAINT "dsr_hindrances_lang_valid" CHECK ("dsr_hindrances"."lang" in ('en', 'ar')),
	CONSTRAINT "dsr_hindrances_cause_valid" CHECK ("dsr_hindrances"."cause_class" in ('owner', 'consultant', 'main_contractor', 'mep_contractor', 'subcontractor', 'supplier', 'authority', 'neutral', 'unknown')),
	CONSTRAINT "dsr_hindrances_neutral_valid" CHECK ("dsr_hindrances"."neutral_cause" in ('weather', 'force_majeure', 'other')),
	CONSTRAINT "dsr_hindrances_authority_valid" CHECK ("dsr_hindrances"."cause_authority_kind" in ('municipality', 'civil_defence', 'utility', 'telecom', 'planning_or_free_zone', 'roads_transport', 'security_regulator', 'land_department', 'other')),
	CONSTRAINT "dsr_hindrances_event_valid" CHECK ("dsr_hindrances"."weather_event" in ('rain', 'sandstorm', 'extreme_heat', 'wind', 'fog', 'thunderstorm')),
	CONSTRAINT "dsr_hindrances_times" CHECK ("dsr_hindrances"."end_at" is null or "dsr_hindrances"."end_at" >= "dsr_hindrances"."start_at"),
	CONSTRAINT "dsr_hindrances_hours" CHECK ("dsr_hindrances"."hours_lost" is null or "dsr_hindrances"."hours_lost" between 0 and 24),
	CONSTRAINT "dsr_hindrances_idle" CHECK ("dsr_hindrances"."crew_idle_count" >= 0),
	CONSTRAINT "dsr_hindrances_neutral" CHECK (("dsr_hindrances"."cause_class" = 'neutral') = ("dsr_hindrances"."neutral_cause" is not null)),
	CONSTRAINT "dsr_hindrances_authority" CHECK (("dsr_hindrances"."cause_class" = 'authority') = ("dsr_hindrances"."cause_authority_kind" is not null) and ("dsr_hindrances"."category" <> 'authority' or "dsr_hindrances"."cause_class" = 'authority')),
	CONSTRAINT "dsr_hindrances_weather" CHECK ("dsr_hindrances"."category" <> 'weather' or ("dsr_hindrances"."weather_event" is not null and "dsr_hindrances"."hours_lost" is not null and "dsr_hindrances"."neutral_cause" is not null and "dsr_hindrances"."neutral_cause" = 'weather'))
);
--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ADD CONSTRAINT "dsr_hindrances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ADD CONSTRAINT "dsr_hindrances_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ADD CONSTRAINT "dsr_hindrances_location_fk" FOREIGN KEY ("tenant_id","project_id","location_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ADD CONSTRAINT "dsr_hindrances_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_hindrances" ADD CONSTRAINT "dsr_hindrances_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_hindrances_client_uq" ON "dsr_hindrances" USING btree ("tenant_id","section_id","client_id") WHERE "dsr_hindrances"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "dsr_hindrances_section_idx" ON "dsr_hindrances" USING btree ("tenant_id","section_id","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_hindrances" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_hindrances"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_hindrances"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_hindrances"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_hindrances"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_hindrances_own_insert" ON "dsr_hindrances" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_hindrances"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "dsr_hindrances_own_update" ON "dsr_hindrances" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("dsr_hindrances"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "dsr_hindrances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "dsr_hindrances_guard" BEFORE INSERT OR UPDATE ON "dsr_hindrances"
  FOR EACH ROW EXECUTE FUNCTION "dsr_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "dsr_hindrances_bump_row_version" BEFORE UPDATE ON "dsr_hindrances"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_hindrances" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("category", "description", "lang", "start_at", "end_at", "hours_lost", "crew_idle_count", "cause_class", "neutral_cause", "cause_authority_kind", "weather_event", "location_id", "trade_codes", "deleted_at", "updated_at", "updated_by") ON "dsr_hindrances" TO "pm_app";
