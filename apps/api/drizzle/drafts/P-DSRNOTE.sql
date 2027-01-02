CREATE TABLE "dsr_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"client_id" uuid,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"lang" text NOT NULL,
	"location_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "dsr_notes_kind_valid" CHECK ("dsr_notes"."kind" in ('safety', 'quality', 'access', 'general')),
	CONSTRAINT "dsr_notes_text_text" CHECK ("dsr_notes"."text" is null or (length("dsr_notes"."text") between 1 and 4000 and "dsr_notes"."text" ~ '[^[:space:]]')),
	CONSTRAINT "dsr_notes_lang_valid" CHECK ("dsr_notes"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "dsr_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_notes" ADD CONSTRAINT "dsr_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_notes" ADD CONSTRAINT "dsr_notes_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_notes" ADD CONSTRAINT "dsr_notes_location_fk" FOREIGN KEY ("tenant_id","project_id","location_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_notes" ADD CONSTRAINT "dsr_notes_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_notes" ADD CONSTRAINT "dsr_notes_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_notes_client_uq" ON "dsr_notes" USING btree ("tenant_id","section_id","client_id") WHERE "dsr_notes"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "dsr_notes_section_idx" ON "dsr_notes" USING btree ("tenant_id","section_id","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_notes" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_notes"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_notes"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_notes_own_insert" ON "dsr_notes" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_notes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "dsr_notes_own_update" ON "dsr_notes" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("dsr_notes"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "dsr_notes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "dsr_notes_guard" BEFORE INSERT OR UPDATE ON "dsr_notes"
  FOR EACH ROW EXECUTE FUNCTION "dsr_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "dsr_notes_bump_row_version" BEFORE UPDATE ON "dsr_notes"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_notes" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("kind", "text", "lang", "location_id", "deleted_at", "updated_at", "updated_by") ON "dsr_notes" TO "pm_app";
