-- The approval of issued minutes (design 03 §4.2). Only the approval columns may change: the
-- issued content stays as it was issued (R-27), and only the chair company's rows are writable.
-- Rollback: REVOKE UPDATE on the five columns, then DROP them and restore the status check. Minutes
-- approved meanwhile become "issued for comment" again; the approval stays in the audit log.
ALTER TABLE "meeting_minutes" ADD COLUMN "approved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD COLUMN "approved_by" uuid;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD COLUMN "approved_by_name" text;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD COLUMN "workflow_instance_id" uuid;
--> statement-breakpoint
ALTER TABLE "meeting_minutes" DROP CONSTRAINT "meeting_minutes_status_valid";
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_status_valid" CHECK ("meeting_minutes"."status" in ('issued_for_comment', 'approved'));
--> statement-breakpoint
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_approval_whole" CHECK (("meeting_minutes"."status" = 'approved') = ("meeting_minutes"."approved_at" is not null and "meeting_minutes"."approved_by" is not null and "meeting_minutes"."approved_by_name" is not null));
--> statement-breakpoint
GRANT UPDATE ("status", "approved_at", "approved_by", "approved_by_name", "workflow_instance_id") ON "meeting_minutes" TO "pm_app";
