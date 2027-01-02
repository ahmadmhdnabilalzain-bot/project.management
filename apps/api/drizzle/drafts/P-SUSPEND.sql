-- Why a company was last suspended or taken back. The column is new and empty: no data statement.
ALTER TABLE "participants" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_status_reason_not_blank" CHECK ("participants"."status_reason" is null or length(btrim("participants"."status_reason")) > 0);
