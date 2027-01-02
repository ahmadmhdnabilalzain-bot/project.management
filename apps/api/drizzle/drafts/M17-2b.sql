-- M17-2b: the question back on a decision (design §3.2). Number it after M17-1a. Restore: drop the
-- four columns.
ALTER TABLE "client_decisions" ADD COLUMN "question_open_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "client_decisions" ADD COLUMN "question_cycle" integer;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD COLUMN "body" text;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD COLUMN "lang" text;
--> statement-breakpoint
ALTER TABLE "client_decision_updates" ADD CONSTRAINT "client_decision_updates_lang_valid" CHECK ("client_decision_updates"."lang" in ('en', 'ar'));
--> statement-breakpoint
GRANT UPDATE ("question_open_since", "question_cycle") ON "client_decisions" TO "pm_app";
