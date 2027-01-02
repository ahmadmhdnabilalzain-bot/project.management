-- M02-15: the codes of printed drawings. One row per printed copy; rows are only ever added.
-- Forward only. Restore: DROP TABLE "drawing_scan_tokens"; codes already on paper then answer as
-- unknown, and a new print gives a working one.
CREATE TABLE "drawing_scan_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_scan_tokens_tenant_hash_uq" UNIQUE("tenant_id","token_hash"),
	CONSTRAINT "drawing_scan_tokens_hash_valid" CHECK ("drawing_scan_tokens"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "drawing_scan_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drawing_scan_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drawing_scan_tokens" ADD CONSTRAINT "drawing_scan_tokens_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_scan_tokens" ADD CONSTRAINT "drawing_scan_tokens_revision_fk" FOREIGN KEY ("tenant_id","project_id","revision_id") REFERENCES "public"."drawing_revisions"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "drawing_scan_tokens" AS PERMISSIVE FOR ALL TO "pm_app" USING ("drawing_scan_tokens"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("drawing_scan_tokens"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "drawing_scan_tokens" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON "drawing_scan_tokens" TO "pm_app";
