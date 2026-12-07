-- Draft migration P-KEY (the leader renumbers it at merge, RULINGS section 7).
-- Platform crypto (P-KEY): per-person data keys, stored wrapped by the key port (ADR-0012 D-07).
-- Prerequisite: role `pm_app` exists (infra/docker/postgres/init/01-roles.sql); `tenants` exists.
-- Adds: `person_data_key` (class TEN). A person has one current key and any number of earlier
-- versions (rotation); a read finds its key by the id inside the envelope. Crypto-shredding
-- tombstones every version, and a trigger makes the tombstone one-way.
-- Rollback/restore: `DROP TABLE person_data_key` (the trigger function goes with a DROP FUNCTION).
-- That destroys every person's data keys and so makes everything sealed under them unreadable for
-- good: restore the table from backup instead of recreating keys, and never drop it while any
-- `*_enc` column still holds ciphertext.

CREATE TABLE "person_data_key" (
	"tenant_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"key_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"wrapping_key_id" text,
	"wrapped_key" "bytea",
	"is_current" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"destroyed_at" timestamp with time zone,
	CONSTRAINT "person_data_key_pk" PRIMARY KEY("tenant_id","subject_id","key_id"),
	CONSTRAINT "person_data_key_key_id_uq" UNIQUE("tenant_id","key_id"),
	CONSTRAINT "person_data_key_state" CHECK (("person_data_key"."destroyed_at" is null and "person_data_key"."wrapped_key" is not null and "person_data_key"."wrapping_key_id" is not null)
        or ("person_data_key"."destroyed_at" is not null and "person_data_key"."wrapped_key" is null and "person_data_key"."wrapping_key_id" is null)),
	CONSTRAINT "person_data_key_wrapped_size" CHECK ("person_data_key"."wrapped_key" is null or octet_length("person_data_key"."wrapped_key") between 16 and 512)
);
--> statement-breakpoint
ALTER TABLE "person_data_key" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_data_key" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "person_data_key_current_uq" ON "person_data_key" USING btree ("tenant_id","subject_id") WHERE "person_data_key"."is_current";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "person_data_key" AS PERMISSIVE FOR ALL TO "pm_app" USING ("person_data_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("person_data_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "person_data_key" FROM PUBLIC;--> statement-breakpoint
-- Read, create on first use or rotation, and the three kinds of update: re-wrap (wrapped_key,
-- wrapping_key_id), retire a version on rotation (is_current) and tombstone (destroyed_at). No
-- DELETE, and `key_id`, `subject_id`, `tenant_id` and `created_at` are immutable for pm_app.
GRANT SELECT, INSERT ON "person_data_key" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("wrapped_key", "wrapping_key_id", "is_current", "destroyed_at") ON "person_data_key" TO "pm_app";--> statement-breakpoint
-- The tombstone is one-way and the identity columns never change, for every role including the
-- schema owner: a destroyed key can neither be revived (`destroyed_at` back to NULL) nor have its
-- wrapped key put back, and no key is ever re-pointed at another person or tenant.
CREATE FUNCTION "person_data_key_guard"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
     OR NEW.key_id IS DISTINCT FROM OLD.key_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'person_data_key identity columns are immutable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'person_data_key_identity_immutable';
  END IF;
  IF OLD.destroyed_at IS NOT NULL THEN
    RAISE EXCEPTION 'person_data_key row is destroyed: crypto-shredding is one-way'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'person_data_key_tombstone_one_way';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "person_data_key_guard" BEFORE UPDATE ON "person_data_key"
  FOR EACH ROW EXECUTE FUNCTION "person_data_key_guard"();
