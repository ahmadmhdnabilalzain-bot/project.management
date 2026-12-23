-- P-SCAN: why a scanned file was refused (RULINGS §15: a password-protected file is refused with
-- its own message). The row keeps the reason, so that a refusal found by the rescan after an outage
-- reaches the person who added the file. A file without a reason passes the check.
ALTER TABLE "attachments" ADD COLUMN "refusal_reason" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_refusal_valid" CHECK ("attachments"."refusal_reason" is null or ("attachments"."refusal_reason" in ('encrypted') and "attachments"."status" in ('scan_failed', 'deleted')));--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD COLUMN "refusal_reason" text;--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD CONSTRAINT "grt_attachments_refusal_valid" CHECK ("grt_attachments"."refusal_reason" is null or ("grt_attachments"."refusal_reason" in ('encrypted') and "grt_attachments"."status" in ('scan_failed', 'deleted')));--> statement-breakpoint
-- When the stored object of an infected or refused file was removed. NULL on such a row means the
-- removal has not succeeded yet, and the rescan tries it again.
ALTER TABLE "attachments" ADD COLUMN "object_removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "grt_attachments" ADD COLUMN "object_removed_at" timestamp with time zone;
