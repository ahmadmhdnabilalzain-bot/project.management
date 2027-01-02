CREATE TABLE "dsr_blocker_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"client_id" uuid,
	"blocker_id" uuid NOT NULL,
	"role" text NOT NULL,
	"hours_lost" numeric(4, 1),
	"crew_idle_count" integer,
	"note" text,
	"lang" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "dsr_blocker_links_role_valid" CHECK ("dsr_blocker_links"."role" in ('encountered', 'raised', 'still_blocked', 'cleared')),
	CONSTRAINT "dsr_blocker_links_hours" CHECK ("dsr_blocker_links"."hours_lost" is null or "dsr_blocker_links"."hours_lost" between 0 and 24),
	CONSTRAINT "dsr_blocker_links_idle" CHECK ("dsr_blocker_links"."crew_idle_count" >= 0),
	CONSTRAINT "dsr_blocker_links_note_text" CHECK ("dsr_blocker_links"."note" is null or (length("dsr_blocker_links"."note") between 1 and 4000 and "dsr_blocker_links"."note" ~ '[^[:space:]]')),
	CONSTRAINT "dsr_blocker_links_lang_valid" CHECK ("dsr_blocker_links"."lang" in ('en', 'ar'))
);
--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" ADD CONSTRAINT "dsr_blocker_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" ADD CONSTRAINT "dsr_blocker_links_section_fk" FOREIGN KEY ("tenant_id","project_id","section_id","owner_org_id") REFERENCES "public"."dsr_sections"("tenant_id","project_id","id","owner_org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" ADD CONSTRAINT "dsr_blocker_links_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" ADD CONSTRAINT "dsr_blocker_links_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_blocker_links_client_uq" ON "dsr_blocker_links" USING btree ("tenant_id","section_id","client_id") WHERE "dsr_blocker_links"."client_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "dsr_blocker_links_once_uq" ON "dsr_blocker_links" USING btree ("tenant_id","section_id","blocker_id","role") WHERE "dsr_blocker_links"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dsr_blocker_links_section_idx" ON "dsr_blocker_links" USING btree ("tenant_id","section_id","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "dsr_blocker_links" AS PERMISSIVE FOR ALL TO "pm_app" USING ("dsr_blocker_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_blocker_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("dsr_blocker_links"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "dsr_blocker_links"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dsr_blocker_links_own_insert" ON "dsr_blocker_links" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("dsr_blocker_links"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
CREATE POLICY "dsr_blocker_links_own_update" ON "dsr_blocker_links" AS RESTRICTIVE FOR UPDATE TO "pm_app" USING ("dsr_blocker_links"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from participants p where p.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and p.project_id = nullif(current_setting('app.project_id', true), '')::uuid and p.organisation_id = nullif(current_setting('app.party_org_id', true), '')::uuid and p.status in ('active') and p.access_mode = 'user' and p.deleted_at is null));--> statement-breakpoint
ALTER TABLE "dsr_blocker_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER "dsr_blocker_links_guard" BEFORE INSERT OR UPDATE ON "dsr_blocker_links"
  FOR EACH ROW EXECUTE FUNCTION "dsr_lines_guard"();
--> statement-breakpoint
CREATE TRIGGER "dsr_blocker_links_bump_row_version" BEFORE UPDATE ON "dsr_blocker_links"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();
--> statement-breakpoint
GRANT SELECT, INSERT ON "dsr_blocker_links" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("hours_lost", "crew_idle_count", "note", "lang", "deleted_at", "updated_at", "updated_by") ON "dsr_blocker_links" TO "pm_app";
