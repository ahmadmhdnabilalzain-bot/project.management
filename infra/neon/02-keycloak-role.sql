-- Neon demo: role for the `keycloak` database (docs/deployment/demo-render-neon.md).
--
-- Run ONCE per Neon project, and again to rotate the password, as the project's
-- owner role, connected to the `keycloak` database over the DIRECT URL:
--
--   export PGHOST=... PGUSER=... PGPASSWORD=... PGDATABASE=keycloak PGSSLMODE=require
--   export KEYCLOAK_DB_PASSWORD=...
--   psql -v ON_ERROR_STOP=1 -f infra/neon/02-keycloak-role.sql
--
--   (The password is read from the environment with \getenv, PostgreSQL 15+ client, so it
--   never appears in `ps` output or in a command line.)
--
-- Keycloak owns its own database and nothing else. It connects over the DIRECT
-- URL: its JDBC pool keeps long-lived sessions and uses session-level features
-- that PgBouncer transaction pooling does not guarantee (Neon connection-pooling
-- docs, "Connection pooling" > unsupported features). The role is created with
-- SQL so it is not a member of `neon_superuser`.

\getenv keycloak_password KEYCLOAK_DB_PASSWORD
SELECT (:{?keycloak_password}) AS have_password \gset
\if :have_password
\else
  \set ON_ERROR_STOP on
  DO $$ BEGIN RAISE EXCEPTION 'Set KEYCLOAK_DB_PASSWORD in the environment.'; END $$;
\endif
SELECT (length(:'keycloak_password') > 0) AS non_empty \gset
\if :non_empty
\else
  \set ON_ERROR_STOP on
  DO $$ BEGIN RAISE EXCEPTION 'KEYCLOAK_DB_PASSWORD must not be empty.'; END $$;
\endif

SELECT 'CREATE ROLE keycloak LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'keycloak') \gexec
SELECT format(
  'ALTER ROLE keycloak WITH LOGIN PASSWORD %L',
  :'keycloak_password') \gexec

GRANT keycloak TO CURRENT_USER WITH SET TRUE;
SELECT format('ALTER DATABASE %I OWNER TO keycloak', current_database()) \gexec
ALTER SCHEMA public OWNER TO keycloak;

-- Keep the project owner able to connect (to re-run this script and to provision), then close the door to everyone else.
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), current_user) \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO keycloak', current_database()) \gexec

-- Only now: a non-superuser owner grants and revokes on the database through this membership,
-- and without it those statements above would only warn.
REVOKE keycloak FROM CURRENT_USER;

DO $check$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'keycloak' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)
  ) THEN
    RAISE EXCEPTION 'keycloak role has privileged attributes';
  END IF;
END
$check$;

\echo 'OK: keycloak owns its database and has no privileged attributes.'
