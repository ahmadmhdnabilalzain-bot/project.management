-- A canonical copy job counts how often its copy was asked for, so that a job that stays queued
-- can be asked for again (each request is a new version of the event).
-- Rollback: drop the two columns; queued jobs then wait for a replay of their dead letter.
ALTER TABLE "grt_document_jobs" ADD COLUMN "requests" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD COLUMN "requested_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_requests_positive" CHECK ("grt_document_jobs"."requests" > 0);
