-- The foreign key of `key_canary` under the name the Drizzle snapshot holds. Migration 0044 wrote it
-- inline, so PostgreSQL named it `key_canary_tenant_id_fkey`, and a later generated `DROP CONSTRAINT`
-- would fail. A rename only: no row is read or rewritten.
-- Rollback: rename it back.
ALTER TABLE "key_canary" RENAME CONSTRAINT "key_canary_tenant_id_fkey" TO "key_canary_tenant_id_tenants_id_fk";
