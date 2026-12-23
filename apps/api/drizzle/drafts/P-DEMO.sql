-- The mark of a demo installation (P-INSTALL). Demo records are written only where it is set, and
-- it can be set only while the installation is empty, so that no client's installation can ever be
-- made into one. No runtime role has a grant on "installation"; the trigger binds its owner too.
--
-- Rollback: DROP TRIGGER "installation_demo_when_empty" ON "installation"; DROP FUNCTION
-- "installation_demo_when_empty"(); ALTER TABLE "installation" DROP COLUMN "demo".
ALTER TABLE "installation" ADD COLUMN "demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE FUNCTION "installation_demo_when_empty"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.demo AND NOT OLD.demo AND public.installation_tenant_state() <> 'none' THEN
    RAISE EXCEPTION 'only an empty installation can be marked a demo'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = 'installation_demo_only_when_empty';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "installation_demo_when_empty"() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER "installation_demo_when_empty" BEFORE UPDATE ON "installation"
  FOR EACH ROW EXECUTE FUNCTION "installation_demo_when_empty"();
