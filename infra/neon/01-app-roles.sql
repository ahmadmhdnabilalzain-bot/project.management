-- Neon demo: roles and grants for the `app` database (docs/deployment/demo-render-neon.md).
--
-- Run ONCE per Neon project, and again to rotate a password, as the project's
-- owner role (the one Neon created with the project, `neondb_owner` by default),
-- connected to the `app` database over the DIRECT (non-pooled) URL:
--
--   export PGHOST=... PGUSER=... PGPASSWORD=... PGDATABASE=app PGSSLMODE=require
--   export PM_MIGRATOR_PASSWORD=... PM_APP_PASSWORD=... PM_RELAY_PASSWORD=...
--   psql -v ON_ERROR_STOP=1 -f infra/neon/01-app-roles.sql
--
--   (libpq reads the connection from the PG* variables and this script reads the three
--   passwords from the environment, so no secret is ever a command-line argument.)
--
-- Four roles, the same model as local dev (infra/docker/postgres/init/01-roles.sql)
-- and ADR-0005. The names are the ones the migrations and the production
-- configuration guard already know (`pm_app`, `pm_migrator`, `pm_relay`, `pm_identity`):
--
--   pm_migrator  owns the database and the schema; runs migrations over the DIRECT
--                URL as Render's pre-deploy command. The running API never uses it.
--   pm_app       the runtime role, used over the POOLED (PgBouncer) URL. Not an owner,
--                no DDL rights, no BYPASSRLS, so row-level security always applies.
--   pm_relay     the event relay (ADR-0013 D2): reads and leases outbox rows of every tenant
--                through role-targeted policies; holds no privilege on any other table.
--   pm_identity  NOLOGIN owner of the identity lookup function (ADR-0005 Amendment 1,
--                ADR-0011 D7). Owns no table, no BYPASSRLS. `pm_migrator` joins it so the
--                auth-session migration can hand the function over. Nobody logs in as it.
--
-- Why SQL and not the Neon Console: roles created in the Console or API are
-- members of `neon_superuser`, which carries BYPASSRLS. Roles created with
-- CREATE ROLE are not. The final block fails the script if either role ended
-- up with a privileged attribute or membership.
--
-- Passwords are read from the environment with psql's \getenv (PostgreSQL 15+ client), so
-- they never appear in `ps` output or in a command line, and are never literals in this file.

\getenv migrator_password PM_MIGRATOR_PASSWORD
\getenv runtime_password PM_APP_PASSWORD
\getenv relay_password PM_RELAY_PASSWORD
SELECT (:{?migrator_password} AND :{?runtime_password} AND :{?relay_password}) AS have_passwords \gset
\if :have_passwords
\else
  \echo 'Set PM_MIGRATOR_PASSWORD, PM_APP_PASSWORD and PM_RELAY_PASSWORD in the environment.'
  \quit
\endif
SELECT (length(:'migrator_password') > 0 AND length(:'runtime_password') > 0 AND length(:'relay_password') > 0) AS non_empty \gset
\if :non_empty
\else
  \echo 'PM_MIGRATOR_PASSWORD, PM_APP_PASSWORD and PM_RELAY_PASSWORD must not be empty.'
  \quit
\endif

-- Create when missing, then always (re)apply attributes and password: re-running rotates them.
SELECT 'CREATE ROLE pm_migrator LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_migrator') \gexec
SELECT 'CREATE ROLE pm_app LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_app') \gexec
SELECT 'CREATE ROLE pm_relay LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_relay') \gexec
SELECT 'CREATE ROLE pm_identity NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_identity') \gexec

SELECT format(
  'ALTER ROLE pm_migrator WITH LOGIN PASSWORD %L',
  :'migrator_password') \gexec
SELECT format(
  'ALTER ROLE pm_app WITH LOGIN PASSWORD %L',
  :'runtime_password') \gexec
SELECT format(
  'ALTER ROLE pm_relay WITH LOGIN PASSWORD %L',
  :'relay_password') \gexec
-- Re-assert the definer role's attributes on every run: it can never log in.
ALTER ROLE pm_identity WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- Server-side bounds that hold whatever the client or the pooler does. PgBouncer in
-- transaction mode does not apply a client's `statement_timeout` startup parameter
-- (verified with PgBouncer 1.22; see the runbook), and a transaction left open pins a
-- shared server connection, so both limits live on the role. They apply to every NEW
-- server connection of the role, i.e. also to pooled ones.
ALTER ROLE pm_app SET statement_timeout = '10s';
ALTER ROLE pm_app SET idle_in_transaction_session_timeout = '30s';

-- Changing an owner requires being able to SET ROLE to the new owner (PostgreSQL 16+).
GRANT pm_migrator TO CURRENT_USER WITH SET TRUE;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
ALTER SCHEMA public OWNER TO pm_migrator;

-- Only the schema owner may create objects, whatever the server default; the runtime role may use them.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Keep the project owner able to connect (to re-run this script and to provision), then close the door to everyone else.
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), current_user) \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay, pm_identity;

-- The migration owner joins the definer role so the auth-session migration can hand it the identity
-- lookup function. A membership, not a login: nobody can sign in as pm_identity.
GRANT pm_identity TO pm_migrator;

-- Postgres 16+ lets the role creator keep admin rights over the role; the owner needs only the
-- SET option above for the ALTERs, so drop it again and keep the grant surface minimal.
REVOKE pm_migrator FROM CURRENT_USER;

-- Fail loudly if the model is not what the application relies on.
DO $check$
DECLARE
  offender text;
BEGIN
  SELECT string_agg(rolname, ', ') INTO offender
  FROM pg_roles
  WHERE rolname IN ('pm_app', 'pm_migrator', 'pm_relay', 'pm_identity')
    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'role(s) with privileged attributes: %', offender;
  END IF;

  SELECT string_agg(r.rolname || ' in ' || g.rolname, ', ') INTO offender
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.member
  JOIN pg_roles g ON g.oid = m.roleid
  WHERE r.rolname IN ('pm_app', 'pm_migrator', 'pm_relay', 'pm_identity')
    AND NOT (r.rolname = 'pm_migrator' AND g.rolname = 'pm_identity');
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected role membership: %', offender;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_identity' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_identity must be NOLOGIN';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba
    WHERE d.datname = current_database() AND r.rolname = 'pm_migrator'
  ) THEN
    RAISE EXCEPTION 'pm_migrator does not own the database';
  END IF;
END
$check$;

\echo 'OK: pm_migrator owns the database; pm_app and pm_relay are plain login roles with no BYPASSRLS; pm_identity is NOLOGIN.'
