ALTER TABLE "client_decisions" ADD COLUMN "sent_content" jsonb;
--> statement-breakpoint
GRANT UPDATE ("sent_content") ON "client_decisions" TO "pm_app";
