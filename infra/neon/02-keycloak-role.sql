-- Neon demo: role for the `keycloak` database (docs/deployment/demo-render-neon.md).
--
-- Run ONCE per Neon project, and again to rotate the password, as the project's
-- owner role, connected to the `keycloak` database over the DIRECT URL:
--
--   psql "$NEON_OWNER_DIRECT_URL_KEYCLOAK" \
--     -v ON_ERROR_STOP=1 \
--     -v keycloak_password="$KEYCLOAK_DB_PASSWORD" \
--     -f infra/neon/02-keycloak-role.sql
--
-- Keycloak owns its own database and nothing else. It connects over the DIRECT
-- URL: its JDBC pool keeps long-lived sessions and uses session-level features
-- that PgBouncer transaction pooling does not guarantee (Neon connection-pooling
-- docs, "Connection pooling" > unsupported features). The role is created with
-- SQL so it is not a member of `neon_superuser`.

\if :{?keycloak_password}
\else
  \echo 'Set -v keycloak_password=...'
  \quit
\endif

SELECT 'CREATE ROLE keycloak LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'keycloak') \gexec
SELECT format(
  'ALTER ROLE keycloak WITH LOGIN PASSWORD %L',
  :'keycloak_password') \gexec

GRANT keycloak TO CURRENT_USER WITH SET TRUE;
SELECT format('ALTER DATABASE %I OWNER TO keycloak', current_database()) \gexec
ALTER SCHEMA public OWNER TO keycloak;
REVOKE keycloak FROM CURRENT_USER;

-- Keep the project owner able to connect (to re-run this script and to provision), then close the door to everyone else.
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), current_user) \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO keycloak', current_database()) \gexec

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
