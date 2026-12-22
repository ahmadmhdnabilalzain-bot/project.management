-- ADR-0007 Amendment 2: one completion of an attachment runs at a time. The column holds the
-- lease's end; null or past means free. No new grant: pm_app already updates the table.
-- Rollback: ALTER TABLE "attachments" DROP COLUMN "completion_lease_until";
ALTER TABLE "attachments" ADD COLUMN "completion_lease_until" timestamp with time zone;
