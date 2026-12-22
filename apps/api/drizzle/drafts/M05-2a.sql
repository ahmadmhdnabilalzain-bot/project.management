ALTER TABLE "blockers" ADD COLUMN "discipline" text;--> statement-breakpoint
ALTER TABLE "blockers" ADD CONSTRAINT "blockers_discipline_valid" CHECK ("blockers"."discipline" is null or "blockers"."discipline" ~ '^[A-Za-z0-9_-]{1,32}$');
--> statement-breakpoint
-- Only what the life cycle steps write. Text, parties and place stay as raised.
GRANT UPDATE ("status", "acknowledged_at", "acknowledged_by", "resolved_at", "resolved_by", "resolution_basis", "closed_at", "closed_by", "escalation_level", "expected_clear_date", "updated_by", "updated_at", "row_version") ON "blockers" TO pm_app;
