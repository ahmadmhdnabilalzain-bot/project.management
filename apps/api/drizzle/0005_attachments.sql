-- Attachments metadata (ADR-0007 slice 1): one tenant-scoped table, ENABLE + FORCE RLS,
-- one equality tenant policy, GRANTs to the runtime role pm_app (which must already exist).
-- uploaded_by is tied to users by the composite (tenant_id, id) foreign key, so an uploader
-- always belongs to the attachment's own tenant.
-- Object keys are t/<tenant_id>/<stage>/<uuid> (random, no content hash, D-16); the key is stored
-- in storage_key and switches from the pending to the stored stage when an upload is confirmed.
-- Rollback/restore: the table is new and nothing references it, so rolling back means
-- DROP TABLE "attachments" (object-storage objects under t/<tenant_id>/ stay and need a
-- bucket-side cleanup) or restoring the pre-migration backup.

CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"original_filename" text NOT NULL,
	"declared_content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"status" text DEFAULT 'pending_upload' NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "attachments_status_valid" CHECK ("attachments"."status" in ('pending_upload', 'quarantined', 'clean', 'rejected', 'deleted')),
	CONSTRAINT "attachments_record_type_format" CHECK ("attachments"."record_type" ~ '^[a-z][a-z0-9_]{1,62}$'),
	CONSTRAINT "attachments_filename_length" CHECK (char_length("attachments"."original_filename") between 1 and 255),
	CONSTRAINT "attachments_size_positive" CHECK ("attachments"."size_bytes" > 0),
	CONSTRAINT "attachments_row_version_positive" CHECK ("attachments"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploader_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachments_tenant_id_idx" ON "attachments" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "attachments_record_idx" ON "attachments" USING btree ("tenant_id","record_type","record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attachments_storage_key_uq" ON "attachments" USING btree ("storage_key");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "attachments" AS PERMISSIVE FOR ALL TO public USING ("attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "attachments" TO "pm_app";
