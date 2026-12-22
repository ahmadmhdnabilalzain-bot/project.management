ALTER TABLE "blockers" ADD COLUMN "discipline" text;--> statement-breakpoint
ALTER TABLE "blockers" ADD CONSTRAINT "blockers_discipline_valid" CHECK ("blockers"."discipline" is null or "blockers"."discipline" ~ '^[A-Za-z0-9_-]{1,32}$');
