-- A canonical copy job counts how often its copy was asked for, so that a job that stays queued
-- can be asked for again (each request is a new version of the event).
-- The count never falls (DJ005), so that the cap on restarts holds.
-- Rollback: drop the trigger, its function and the two columns; queued jobs then wait for a replay of their dead letter.
ALTER TABLE "grt_document_jobs" ADD COLUMN "requests" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD COLUMN "requested_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "grt_document_jobs" ADD CONSTRAINT "grt_document_jobs_requests_positive" CHECK ("grt_document_jobs"."requests" > 0);--> statement-breakpoint
CREATE FUNCTION "public"."grt_document_jobs_requests_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.requests < OLD.requests THEN
		RAISE EXCEPTION 'grt_document_jobs: the number of requests only increases'
			USING ERRCODE = 'DJ005';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "grt_document_jobs_requests_guard" BEFORE UPDATE ON "grt_document_jobs"
	FOR EACH ROW EXECUTE FUNCTION "public"."grt_document_jobs_requests_guard"();
