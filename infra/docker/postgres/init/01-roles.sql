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

-- Device attendance (migration 0008): the definer that resolves a device id to its tenant before
-- the tenant is known. Both roles are NOLOGIN. `pm_attendance_def` owns the function and reads two
-- tables through role-targeted policies; only `pm_attendance_verifier` may execute it, and `pm_app`
-- inherits that. `pm_migrator` must be able to SET ROLE to the definer owner to hand the function over.
CREATE ROLE pm_attendance_def NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE pm_attendance_verifier NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_attendance_def TO pm_migrator;
GRANT pm_attendance_verifier TO pm_app;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay', current_database()) \gexec

ALTER SCHEMA public OWNER TO pm_migrator;
-- Defence in depth: only the schema owner may create objects, whatever the server default.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay;
