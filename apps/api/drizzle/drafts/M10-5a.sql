-- M10-5a (design 06 section 13, AM-15): production refuses a database that holds demo gates. The
-- start-up check has no tenant, so it asks a definer function, which answers yes or no only.
-- Already on; said here because this draft changes the table (drafts: snapshot check).
ALTER TABLE "attendance_devices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "installation_demo_gates" ON "attendance_devices" AS PERMISSIVE FOR SELECT TO "pm_installation_definer" USING ("attendance_devices"."is_simulated");
--> statement-breakpoint
CREATE FUNCTION "installation_has_demo_gates"() RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.attendance_devices WHERE is_simulated)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_has_demo_gates"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_has_demo_gates"() TO "pm_app", "pm_relay";
--> statement-breakpoint
GRANT SELECT ("is_simulated") ON "attendance_devices" TO "pm_installation_definer";
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_installation_definer";
--> statement-breakpoint
ALTER FUNCTION "installation_has_demo_gates"() OWNER TO "pm_installation_definer";
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_installation_definer";
