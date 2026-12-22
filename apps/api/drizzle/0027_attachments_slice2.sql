-- Attachments slice 2 (ADR-0007): the table becomes class WSH (project scope), gains the scan
-- verdict states and the sweeper's narrow access.
-- - project_id is NOT NULL without a default. The table has never held rows in any environment
--   (slice 1 routes answered 401 until the policy wiring), and this statement fails loudly if one
--   does, rather than guessing a project. Rolling forward over data needs expand/contract instead.
-- - The one tenant policy is dropped and recreated as `tenant_project_scope` TO pm_app: tenant AND project
--   from the transaction (app.tenant_id, app.project_id), a single permissive policy, no OR.
-- - Prerequisite: role `pm_attachment_sweeper` exists (infra/docker/postgres/init/01-roles.sql). It
--   has no BYPASSRLS; it reads pending uploads of every tenant through the role-targeted policies
--   below, may only move them to `deleted`, and holds no privilege on any other table. Its SELECT
--   policy also shows `deleted` rows because PostgreSQL checks an UPDATE's new row against it.
-- Rollback/restore: drop the two sweeper policies and grants, replace the policy with
-- `tenant_isolation` and the tenant-only predicate, drop the added columns and constraints, and
-- restore the old status CHECK; or restore the pre-migration backup. Rows in `infected` or
-- `scan_failed` need a decision first (delete them) because the old CHECK refuses those values.

ALTER TABLE "attachments" DROP CONSTRAINT "attachments_status_valid";--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "project_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "scan_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "scanned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachments_project_idx" ON "attachments" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "attachments_pending_age_idx" ON "attachments" USING btree ("created_at") WHERE "attachments"."status" = 'pending_upload';--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_scan_attempts_nonnegative" CHECK ("attachments"."scan_attempts" >= 0);--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_status_valid" CHECK ("attachments"."status" in ('pending_upload', 'quarantined', 'clean', 'infected', 'scan_failed', 'rejected', 'deleted'));--> statement-breakpoint
DROP POLICY "tenant_isolation" ON "attachments" CASCADE;--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "attachments" AS PERMISSIVE FOR ALL TO "pm_app" USING ("attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("attachments"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "attachments"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sweeper_select" ON "attachments" AS PERMISSIVE FOR SELECT TO "pm_attachment_sweeper" USING ("attachments"."status" in ('pending_upload', 'deleted'));--> statement-breakpoint
CREATE POLICY "sweeper_update" ON "attachments" AS PERMISSIVE FOR UPDATE TO "pm_attachment_sweeper" USING ("attachments"."status" = 'pending_upload') WITH CHECK ("attachments"."status" = 'deleted');--> statement-breakpoint
GRANT SELECT ("completion_lease_until", "id", "tenant_id", "project_id", "storage_key", "status", "created_at", "row_version") ON "attachments" TO "pm_attachment_sweeper";--> statement-breakpoint
GRANT UPDATE ("status", "updated_at", "row_version") ON "attachments" TO "pm_attachment_sweeper";
