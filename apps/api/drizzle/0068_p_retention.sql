-- Retention of the event transport tables (ADR-0013 D1, D4, D7). The relay may delete an outbox row
-- published more than 3 days ago (the shortest retention the configuration allows), and an inbox row
-- older than 35 days. An unpublished row has no published_at, so no retention setting reaches it.
-- Rollback: revoke the two DELETE grants and SELECT on inbox_event from pm_relay, and drop the three
-- policies. Deleted rows come back only from a backup; they are transport, never the audit record.

-- Named so the schema snapshot check knows the draft changes these tables' policies.
ALTER TABLE "outbox_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "relay_purge" ON "outbox_event" AS PERMISSIVE FOR DELETE TO "pm_relay" USING ("outbox_event"."published_at" is not null and "outbox_event"."published_at" < now() - interval '3 days');--> statement-breakpoint
CREATE POLICY "relay_retention_select" ON "inbox_event" AS PERMISSIVE FOR SELECT TO "pm_relay" USING ("inbox_event"."processed_at" < now() - interval '35 days');--> statement-breakpoint
CREATE POLICY "relay_retention_delete" ON "inbox_event" AS PERMISSIVE FOR DELETE TO "pm_relay" USING ("inbox_event"."processed_at" < now() - interval '35 days');--> statement-breakpoint
GRANT DELETE ON "outbox_event" TO "pm_relay";--> statement-breakpoint
GRANT SELECT, DELETE ON "inbox_event" TO "pm_relay";
