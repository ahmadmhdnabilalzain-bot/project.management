-- Which import the programme came from: only that one is written back (design programme.md §7).
-- Alters a table of P-PROG: number after it. Forward only. Rollback: DROP COLUMN applied_import_id.
ALTER TABLE "programme" ADD COLUMN "applied_import_id" uuid;
