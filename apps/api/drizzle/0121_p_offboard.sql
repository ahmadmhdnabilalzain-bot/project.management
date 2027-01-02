-- Offboarding a person (M11-2a, design staff documents 3.8): pm_app may now close a record. The
-- trigger person_record_rules already refuses any change to a closed one, and the check
-- person_record_offboarded_has_dates requires both dates. Rollback: REVOKE the same columns.
GRANT UPDATE ("status", "offboarded_at", "end_of_service_at") ON "person_record" TO "pm_app";
--> statement-breakpoint
-- Somebody who comes back gets a new record: the keys count only people who have not left.
-- Rollback: recreate both without the status, once no one has two records.
-- Changes nothing: row security is on already. It names the table whose indexes change below, so
-- the schema check leaves it to this draft until renumbering (RULINGS section 11).
ALTER TABLE "person_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "person_record_user_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "person_record_user_unique" ON "person_record" USING btree ("tenant_id","owner_org_id","user_id") WHERE "person_record"."user_id" is not null and "person_record"."status" <> 'offboarded';--> statement-breakpoint
DROP INDEX "person_record_worker_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "person_record_worker_unique" ON "person_record" USING btree ("tenant_id","owner_org_id","worker_id") WHERE "person_record"."worker_id" is not null and "person_record"."status" <> 'offboarded';
