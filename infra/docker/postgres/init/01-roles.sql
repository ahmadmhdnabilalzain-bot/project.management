-- Runs once, as the Postgres superuser, when the database volume is first created.
-- The integration tests execute this same file, so local dev, CI and tests share
-- one role model (ADR-0005).
--
-- Four roles, deliberately different:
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

-- Owner of the identity lookup functions (ADR-0005 Amendment 1, ADR-0011 D7). NOLOGIN, owns no table,
-- not BYPASSRLS: it reaches `identity` only through the two policies and grants that name it. The
-- migration owner joins it so migration 0006 can hand the two functions over.
CREATE ROLE pm_identity NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_identity TO pm_migrator;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay', current_database()) \gexec

ALTER SCHEMA public OWNER TO pm_migrator;
-- Defence in depth: only the schema owner may create objects, whatever the server default.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay, pm_identity;
