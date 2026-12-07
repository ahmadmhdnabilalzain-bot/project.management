-- Platform crypto (P-KEY): per-person data keys, stored wrapped by the key port (ADR-0012 D-07).
-- Prerequisite: role `pm_app` exists (infra/docker/postgres/init/01-roles.sql); `tenants` exists.
-- Adds: `person_data_key` (class TEN, one row per person record, wrapped data key, tombstone on
-- crypto-shredding). No row is deleted and no column other than the three below ever changes.
-- Rollback/restore: `DROP TABLE person_data_key`. That destroys every person's data key, which makes
-- everything sealed under them unreadable for good: restore the table from backup instead of
-- recreating keys, and never drop it while any `*_enc` column still holds ciphertext.

CREATE TABLE "person_data_key" (
	"tenant_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"key_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"wrapping_key_id" text,
	"wrapped_key" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"destroyed_at" timestamp with time zone,
	CONSTRAINT "person_data_key_pk" PRIMARY KEY("tenant_id","subject_id"),
	CONSTRAINT "person_data_key_key_id_uq" UNIQUE("tenant_id","key_id"),
	CONSTRAINT "person_data_key_state" CHECK (("person_data_key"."destroyed_at" is null and "person_data_key"."wrapped_key" is not null and "person_data_key"."wrapping_key_id" is not null)
        or ("person_data_key"."destroyed_at" is not null and "person_data_key"."wrapped_key" is null and "person_data_key"."wrapping_key_id" is null)),
	CONSTRAINT "person_data_key_wrapped_size" CHECK ("person_data_key"."wrapped_key" is null or octet_length("person_data_key"."wrapped_key") between 16 and 512)
);
--> statement-breakpoint
ALTER TABLE "person_data_key" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_data_key" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "person_data_key" AS PERMISSIVE FOR ALL TO "pm_app" USING ("person_data_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("person_data_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "person_data_key" FROM PUBLIC;--> statement-breakpoint
-- Read, create on first use, and tombstone. No DELETE, and UPDATE only on the three columns the
-- crypto-shredding path sets, so `key_id`, `subject_id` and `created_at` are immutable for pm_app.
GRANT SELECT, INSERT ON "person_data_key" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("wrapped_key", "wrapping_key_id", "destroyed_at") ON "person_data_key" TO "pm_app";
