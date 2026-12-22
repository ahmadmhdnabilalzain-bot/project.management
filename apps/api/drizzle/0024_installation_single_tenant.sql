-- L59-ONE: one installation holds exactly one tenant (L-059, RULINGS §13).
--
-- The database refuses a second tenant by itself, whatever profile any process runs under: the
-- setting row below starts with `multiple_tenants_allowed = false`, and only a database that says
-- otherwise (local, demo, tests) takes a second one.
--
-- Requires the role `pm_installation_definer` (NOLOGIN, `pm_migrator` a member), created by
-- infra/docker/postgres/init/01-roles.sql and infra/neon/01-app-roles.sql BEFORE this runs.
--
-- Rollback: DROP TRIGGER "tenants_single_installation" ON "tenants"; DROP FUNCTION
-- "installation_refuse_second_tenant"(), "installation_tenant_state"(),
-- "installation_allows_many_tenants"(); DROP POLICY "installation_count" ON "tenants";
-- DROP TABLE "installation". No tenant data is changed. Roll back the code first: the processes
-- refuse to start outside local and demo when the functions are missing.
CREATE TABLE "installation" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"multiple_tenants_allowed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "installation_single_row" CHECK ("installation"."singleton")
);
--> statement-breakpoint
INSERT INTO "installation" DEFAULT VALUES;
--> statement-breakpoint
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "installation_count" ON "tenants" AS PERMISSIVE FOR SELECT TO "pm_installation_definer" USING (true);
--> statement-breakpoint
-- Runs as its owner, so that the count is complete whoever inserts, and the inserting role needs no
-- privilege on "installation". Writing the row (not only locking it) makes simultaneous creations
-- take turns: under READ COMMITTED the second one then counts both tenants and is refused; under
-- REPEATABLE READ or SERIALIZABLE it fails with a serialisation error (40001).
CREATE FUNCTION "installation_refuse_second_tenant"() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_many_allowed boolean;
BEGIN
  UPDATE public.installation SET singleton = singleton
    RETURNING multiple_tenants_allowed INTO v_many_allowed;
  IF v_many_allowed IS NULL THEN
    RAISE EXCEPTION 'the installation setting row is missing, so no tenant can be created'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'installation_single_tenant',
            HINT = 'Restore the database from a backup.';
  END IF;
  IF NOT v_many_allowed AND (SELECT count(*) FROM public.tenants) > 1 THEN
    RAISE EXCEPTION 'this installation already has its tenant; a second one is refused (L-059)'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'installation_single_tenant',
            HINT = 'Each client has its own installation: set one up for the new client.';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- "none", "one" or "many": never an id or a name.
CREATE FUNCTION "installation_tenant_state"() RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE count(*) WHEN 0 THEN 'none' WHEN 1 THEN 'one' ELSE 'many' END
    FROM (SELECT 1 FROM public.tenants LIMIT 2) AS first_two
$$;
--> statement-breakpoint
-- A missing row counts as allowed, which the callers refuse.
CREATE FUNCTION "installation_allows_many_tenants"() RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce((SELECT multiple_tenants_allowed FROM public.installation), true)
$$;
--> statement-breakpoint
CREATE TRIGGER "tenants_single_installation" AFTER INSERT OR UPDATE OF "id" ON "tenants"
  FOR EACH STATEMENT EXECUTE FUNCTION "installation_refuse_second_tenant"();
--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_refuse_second_tenant"(), "installation_tenant_state"(), "installation_allows_many_tenants"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_tenant_state"(), "installation_allows_many_tenants"() TO "pm_app", "pm_relay";
--> statement-breakpoint
-- Counting needs one column: the role can read no name.
GRANT SELECT ("id") ON "tenants" TO "pm_installation_definer";
--> statement-breakpoint
-- UPDATE of the key column only, for the serialising write: the role cannot opt a database in.
GRANT SELECT, UPDATE ("singleton") ON "installation" TO "pm_installation_definer";
--> statement-breakpoint
-- ALTER FUNCTION ... OWNER TO needs CREATE on the schema for the new owner, so it is granted for
-- these statements and taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_installation_definer";
--> statement-breakpoint
ALTER FUNCTION "installation_refuse_second_tenant"() OWNER TO "pm_installation_definer";
--> statement-breakpoint
ALTER FUNCTION "installation_tenant_state"() OWNER TO "pm_installation_definer";
--> statement-breakpoint
ALTER FUNCTION "installation_allows_many_tenants"() OWNER TO "pm_installation_definer";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_installation_definer";
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_installation_definer";
--> statement-breakpoint
-- A database that already holds two tenants is refused here, in words an operator can act on.
-- The migrator runs the pending migrations in one transaction, so nothing above is kept.
DO $$
BEGIN
  IF public.installation_tenant_state() = 'many' THEN
    RAISE EXCEPTION 'this database holds more than one tenant, and an installation serves exactly one. Nothing was changed. Keep one tenant per database, then migrate again; a local or demo database can be recreated.'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'installation_single_tenant';
  END IF;
END
$$;
