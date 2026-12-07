-- Neon demo: the attachment sweeper's database role (docs/deployment/demo-render-neon.md).
--
-- Run ONCE per Neon project BEFORE the first deploy that carries the `attachments_slice2` migration (it
-- grants to this role and fails if it does not exist), and again to rotate the password. Run it
-- as the project's owner role, connected to the `app` database over the DIRECT URL, after
-- 01-app-roles.sql:
--
--   export PGHOST=... PGUSER=... PGPASSWORD=... PGDATABASE=app PGSSLMODE=require
--   export PM_ATTACHMENT_SWEEPER_PASSWORD=...
--   psql -v ON_ERROR_STOP=1 -f infra/neon/03-attachment-sweeper-role.sql
--
-- The role is created with SQL, never in the Neon Console: Console roles join `neon_superuser`,
-- which carries BYPASSRLS. The sweeper (ADR-0007) reads abandoned uploads of every tenant through
-- role-targeted row-level-security policies, so it must NOT bypass RLS. Its table privileges are
-- column-level and are granted by the `attachments_slice2` migration, not here. The final block fails the script if
-- the role ended up privileged or in any other role.

\getenv sweeper_password PM_ATTACHMENT_SWEEPER_PASSWORD
SELECT (:{?sweeper_password}) AS have_password \gset
\if :have_password
\else
  \echo 'Set PM_ATTACHMENT_SWEEPER_PASSWORD in the environment.'
  \quit
\endif
SELECT (length(:'sweeper_password') > 0) AS non_empty \gset
\if :non_empty
\else
  \echo 'PM_ATTACHMENT_SWEEPER_PASSWORD must not be empty.'
  \quit
\endif

SELECT 'CREATE ROLE pm_attachment_sweeper LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_attachment_sweeper') \gexec
SELECT format('ALTER ROLE pm_attachment_sweeper WITH LOGIN PASSWORD %L', :'sweeper_password') \gexec

-- Server-side bounds, as for pm_app: they apply to every new connection of the role.
ALTER ROLE pm_attachment_sweeper SET statement_timeout = '30s';
ALTER ROLE pm_attachment_sweeper SET idle_in_transaction_session_timeout = '30s';

SELECT format('GRANT CONNECT ON DATABASE %I TO pm_attachment_sweeper', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO pm_attachment_sweeper;

DO $check$
DECLARE
  offender text;
BEGIN
  SELECT string_agg(rolname, ', ') INTO offender
  FROM pg_roles
  WHERE rolname = 'pm_attachment_sweeper'
    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'role with privileged attributes: %', offender;
  END IF;

  SELECT string_agg(g.rolname, ', ') INTO offender
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.member
  JOIN pg_roles g ON g.oid = m.roleid
  WHERE r.rolname = 'pm_attachment_sweeper';
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'pm_attachment_sweeper is a member of: %', offender;
  END IF;
END
$check$;

\echo 'OK: pm_attachment_sweeper is a plain login role with no BYPASSRLS.'
