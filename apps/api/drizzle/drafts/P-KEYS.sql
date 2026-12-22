-- P-KEYS part 3 (ADR-0019 D5.2): an escrow copy of every person data key, on the key's own row.
-- Rollback: drop the constraint and the two columns. Nothing else reads them.
ALTER TABLE "person_data_key" ADD COLUMN "escrow_key_id" text;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD COLUMN "escrow_wrapped_key" bytea;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_escrow" CHECK (("person_data_key"."escrow_wrapped_key" is null) = ("person_data_key"."escrow_key_id" is null)
  and ("person_data_key"."destroyed_at" is null or "person_data_key"."escrow_wrapped_key" is null));--> statement-breakpoint
GRANT UPDATE ("escrow_key_id", "escrow_wrapped_key") ON "person_data_key" TO "pm_app";
--> statement-breakpoint
CREATE TABLE "key_canary" (
	"tenant_id" uuid PRIMARY KEY NOT NULL REFERENCES "tenants"("id") ON DELETE restrict,
	"envelope" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "key_canary" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "key_canary" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "key_canary" AS PERMISSIVE FOR ALL TO "pm_app" USING ("key_canary"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("key_canary"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "key_canary" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON "key_canary" TO "pm_app";
--> statement-breakpoint
-- The holder of each key (L61-PEOPLE): only the organisation that holds the person's records sees
-- the row. NOT NULL without a default on purpose: no released code writes this table, so it is
-- empty, and if it is not the migration must stop, since no holder can be guessed.
-- Rollback: drop the trigger, its function, the policy, the index and the column, then recreate
-- person_data_key_current_uq on (tenant_id, subject_id) WHERE is_current.
ALTER TABLE "person_data_key" ADD COLUMN "owner_org_id" uuid NOT NULL;--> statement-breakpoint
DROP INDEX "person_data_key_current_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "person_data_key_current_uq" ON "person_data_key" USING btree ("tenant_id","owner_org_id","subject_id") WHERE "person_data_key"."is_current";--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "person_data_key" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("person_data_key"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("person_data_key"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
-- The holder is an organisation of the tenant. A trigger rather than a foreign key, because the
-- canary's key has a reserved holder that is no organisation. It also keeps the holder from
-- changing: a key is never handed to another party.
CREATE FUNCTION "person_data_key_holder"() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.owner_org_id IS DISTINCT FROM OLD.owner_org_id THEN
      RAISE EXCEPTION 'person_data_key holder is immutable'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'person_data_key_holder_immutable';
    END IF;
  ELSIF NOT (NEW.owner_org_id = '00000000-0000-4000-8000-00000000ca17'
             AND NEW.subject_id = '00000000-0000-4000-8000-00000000ca17')
        AND NOT EXISTS (SELECT 1 FROM public.organisations o
                        WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.owner_org_id) THEN
    RAISE EXCEPTION 'person_data_key holder is not an organisation of the tenant'
      USING ERRCODE = 'foreign_key_violation', CONSTRAINT = 'person_data_key_holder_known';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "person_data_key_holder" BEFORE INSERT OR UPDATE ON "person_data_key"
  FOR EACH ROW EXECUTE FUNCTION "person_data_key_holder"();--> statement-breakpoint
-- The API's start-up check of the key canary (ADR-0019 D5.2) runs before any tenant is bound.
-- An installation holds one tenant (L-059); NULL when there is none or more than one.
CREATE FUNCTION "installation_tenant_id"() RETURNS uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
    FROM (SELECT id FROM public.tenants LIMIT 2) AS first_two
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_tenant_id"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_tenant_id"() TO "pm_app";--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_installation_definer";--> statement-breakpoint
ALTER FUNCTION "installation_tenant_id"() OWNER TO "pm_installation_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_installation_definer";
--> statement-breakpoint
-- A key nothing can open, marked by an operator. The wrapped bytes stay for a later recovery.
-- Rollback: drop the constraint and the two columns.
ALTER TABLE "person_data_key" ADD COLUMN "lost_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_lost" CHECK (("person_data_key"."lost_at" is null) = ("person_data_key"."lost_reason" is null)
  and ("person_data_key"."destroyed_at" is null or "person_data_key"."lost_at" is null)
  and char_length("person_data_key"."lost_reason") between 1 and 500);--> statement-breakpoint
GRANT UPDATE ("lost_at", "lost_reason") ON "person_data_key" TO "pm_app";
