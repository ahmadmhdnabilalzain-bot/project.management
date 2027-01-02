-- Why a company was last suspended or taken back, and which parts one suspension stopped. The
-- columns are new and empty: no data statement.
ALTER TABLE "participants" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "suspension_id" uuid;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_status_reason_not_blank" CHECK ("participants"."status_reason" is null or length(btrim("participants"."status_reason")) > 0);--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_suspension_only_while_suspended" CHECK ("participants"."suspension_id" is null or "participants"."status" = 'suspended');
