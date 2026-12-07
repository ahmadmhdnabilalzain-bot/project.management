-- Runs once, as the Postgres superuser, when the database volume is first created.
-- The integration tests execute this same file, so local dev, CI and tests share
-- one role model (ADR-0005).
--
-- Three roles, deliberately different:
--   pm_migrator  owns the schema and runs migrations. Never used by the running app.
--   pm_app       the runtime role. No BYPASSRLS, not an owner, no DDL rights, so
--                row-level security always applies to it.
--
-- The passwords below are LOCAL DEVELOPMENT defaults only. Real environments
-- provision these roles through infrastructure with generated passwords.

CREATE ROLE pm_migrator LOGIN PASSWORD 'pm_migrator_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

CREATE ROLE pm_app LOGIN PASSWORD 'pm_app_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- The event relay (ADR-0013 D2): reads and leases outbox rows of every tenant. NOT
-- BYPASSRLS: it reaches other tenants' rows only through role-targeted policies on
-- the outbox table, and holds no privilege on any other table.
CREATE ROLE pm_relay LOGIN PASSWORD 'pm_relay_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- The abandoned-upload sweeper (ADR-0007 slice 2): reads pending attachment uploads of every
-- tenant and may only mark them deleted. NOT BYPASSRLS: it reaches other tenants' rows only
-- through role-targeted policies on the attachments table, and holds no privilege on any other table.
CREATE ROLE pm_attachment_sweeper LOGIN PASSWORD 'pm_attachment_sweeper_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay, pm_attachment_sweeper', current_database()) \gexec

ALTER SCHEMA public OWNER TO pm_migrator;
-- Defence in depth: only the schema owner may create objects, whatever the server default.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay, pm_attachment_sweeper;
