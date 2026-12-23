-- The attachment sweeper removes objects of shared records that no row names (RULINGS, "Shared
-- records and their files"). It judges only the files of a tenant its database has: pointed at
-- another database, "no row" would be true of every file. Its role reads no tenant, so two definer
-- functions owned by `pm_installation_definer` answer: whether there is any, and whether this one
-- is there. Neither gives an id or a name away.
--
-- Rollback: REVOKE EXECUTE ON FUNCTION "installation_tenant_state"() FROM
-- "pm_attachment_sweeper"; DROP FUNCTION "installation_has_tenant"(uuid). Roll back the code first.
GRANT CREATE ON SCHEMA public TO "pm_installation_definer";
--> statement-breakpoint
SET LOCAL ROLE pm_installation_definer;
--> statement-breakpoint
CREATE FUNCTION "installation_has_tenant"(p_tenant_id uuid) RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_has_tenant"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "installation_has_tenant"(uuid), "installation_tenant_state"() TO "pm_attachment_sweeper";
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_installation_definer";
