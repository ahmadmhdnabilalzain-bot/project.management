-- M10-3b: the emergency list keeps whoever has no recorded exit, however long ago they came in
-- (`attendance-presence`). It asks for the last counted swipe and the last waiting arrival of each
-- worker the company holds, one index probe each. Without these indexes a probe reads every event.
--
-- Data: none; two indexes on an append-only table. Their creation locks writes to
-- "attendance_event" for as long as it takes to read it once.
-- Rollback: DROP INDEX "attendance_event_worker_idx", "attendance_event_waiting_idx".
CREATE INDEX "attendance_event_worker_idx" ON "attendance_event" USING btree ("tenant_id","project_id","worker_id","id");--> statement-breakpoint
CREATE INDEX "attendance_event_waiting_idx" ON "attendance_event" USING btree ("tenant_id","project_id","worker_id","id") WHERE "attendance_event"."verification" = 'unverified' and "attendance_event"."direction" = 'in';
