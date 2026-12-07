-- Scope platform (ADR-0005 Amendment 2, leader ruling R9): record_number_counter is the first
-- WSH table, so it takes the WSH policy shape: ONE PERMISSIVE `tenant_project_scope` policy
-- TO pm_app limiting rows to the transaction's tenant AND project (app.tenant_id, app.project_id).
-- It replaces `tenant_isolation`, which was tenant-only and applied to PUBLIC.
--
-- Effect: a transaction that has not bound a project (plain `withTenant`) sees and writes no
-- counter rows. Callers use `withScope`; NumberingService runs inside the caller's transaction.
-- Data: no row is touched and none needs a backfill; the foreign key already ties every row to a
-- project of the same tenant.
-- Rollback: ALTER POLICY "tenant_project_scope" ON "record_number_counter" RENAME TO
-- "tenant_isolation"; then ALTER POLICY ... TO public USING/WITH CHECK (tenant_id = app.tenant_id).
ALTER POLICY "tenant_isolation" ON "record_number_counter" RENAME TO "tenant_project_scope";--> statement-breakpoint
ALTER POLICY "tenant_project_scope" ON "record_number_counter" TO pm_app USING ("record_number_counter"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_number_counter"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("record_number_counter"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_number_counter"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
