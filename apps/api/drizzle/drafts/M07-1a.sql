-- M07-1a: why an inspection request was cancelled. Until now the reason was asked for and dropped;
-- requests cancelled before this keep none. Restore: drop the constraint and the column.
ALTER TABLE "inspection_requests" ADD COLUMN "cancel_reason" text;
--> statement-breakpoint
ALTER TABLE "inspection_requests" ADD CONSTRAINT "inspection_requests_cancel_reason_only_cancelled" CHECK ("inspection_requests"."cancel_reason" is null or "inspection_requests"."status" = 'cancelled');
--> statement-breakpoint
GRANT UPDATE ("cancel_reason") ON "inspection_requests" TO "pm_app";
