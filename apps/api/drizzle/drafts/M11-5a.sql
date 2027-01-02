-- M11-5a: the warnings already sent about a company's own documents (class PRV). One table, no
-- change to an existing one, no data changed.
--
-- Rollback: DROP TABLE "expiry_notice"; the next run then warns again of the current step.
CREATE TABLE "expiry_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"document_kind" text NOT NULL,
	"document_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"step" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expiry_notice_once" UNIQUE("tenant_id","owner_org_id","document_kind","document_id","due_on","step"),
	CONSTRAINT "expiry_notice_kind_valid" CHECK ("expiry_notice"."document_kind" in ('person', 'company', 'keeper'))
);
--> statement-breakpoint
ALTER TABLE "expiry_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expiry_notice" ADD CONSTRAINT "expiry_notice_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expiry_notice" ADD CONSTRAINT "expiry_notice_owner_fk" FOREIGN KEY ("tenant_id","owner_org_id") REFERENCES "public"."organisations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "expiry_notice" AS PERMISSIVE FOR ALL TO "pm_app" USING ("expiry_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("expiry_notice"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "expiry_notice" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("expiry_notice"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("expiry_notice"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "expiry_notice" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON "expiry_notice" TO "pm_app";
