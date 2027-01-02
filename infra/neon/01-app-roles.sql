-- Neon demo: roles and grants for the `app` database (docs/deployment/demo-render-neon.md).
--
-- Run ONCE per Neon project, and again to rotate a password, as the project's
-- owner role (the one Neon created with the project, `neondb_owner` by default),
-- connected to the `app` database over the DIRECT (non-pooled) URL:
--
--   export PGHOST=... PGUSER=... PGPASSWORD=... PGDATABASE=app PGSSLMODE=require
--   export PM_MIGRATOR_PASSWORD=... PM_APP_PASSWORD=... PM_RELAY_PASSWORD=...
--   export PM_ATTACHMENT_SWEEPER_PASSWORD=... PM_TIMER_PASSWORD=... PM_AUDITOR_PASSWORD=...
--   psql -v ON_ERROR_STOP=1 -f infra/neon/01-app-roles.sql
--
--   (libpq reads the connection from the PG* variables and this script reads the six
--   passwords from the environment, so no secret is ever a command-line argument.)
--
-- The roles, the same model as local dev (the scripts in infra/docker/postgres/init/),
-- ADR-0005, ADR-0011 and ADR-0013. The names are the ones the migrations and the production
-- configuration guard already know (`pm_migrator`, `pm_app`, `pm_relay`, `pm_timer`,
-- `pm_attachment_sweeper`, `pm_workflow_definer`, `pm_grant_definer`, `pm_identity`, `pm_installation_definer`,
-- `pm_provisioning_definer`,
-- `pm_notification_definer`, `pm_contract_definer`, `pm_roster_definer`,
-- `pm_tender_party`, `pm_chat`, `pm_bidder`, `pm_seal`). All must exist BEFORE the first migration run:
--
--   pm_migrator  owns the database and the schema; runs migrations over the DIRECT
--                URL as Render's pre-deploy command. The running API never uses it.
--   pm_app       the runtime role, used over the POOLED (PgBouncer) URL. Not an owner,
--                no DDL rights, no BYPASSRLS, so row-level security always applies.
--   pm_relay     the event relay (ADR-0013). No BYPASSRLS: it reaches outbox rows of every
--                tenant only through the role-targeted policies the migrations create, and
--                gets table privileges from the migrations only. No process uses it yet.
--   pm_attachment_sweeper  the abandoned-upload sweeper (ADR-0007): reads pending uploads of every
--                tenant through role-targeted policies; column-level grants on `attachments` only.
--                NOBYPASSRLS. The migration that grants to it needs it to exist first.
--   pm_timer     the workflow timer job of the worker (ADR-0014 D4): reads the timers that are due,
--                in every tenant, and nothing else. NOBYPASSRLS.
--   pm_auditor   the daily audit verification of the worker (threat model D-09): reads the audit
--                log and writes nothing. NOBYPASSRLS.
--   pm_identity  NOLOGIN owner of the identity lookup function (ADR-0005 Amendment 1,
--                ADR-0011 D7). Owns no table, no BYPASSRLS. `pm_migrator` joins it so the
--                auth-session migration can hand the function over. Nobody logs in as it.
--   pm_notification_definer  NOLOGIN owner of the planner's mute lookup (ADR-0015), with
--                `pm_migrator` as a member for the same reason. Nobody logs in as it.
--   pm_roster_definer  NOLOGIN owner of the deployed headcount function, with `pm_migrator` as a
--                member. Nobody logs in as it.
--
-- Why SQL and not the Neon Console: roles created in the Console or API are
-- members of `neon_superuser`, which carries BYPASSRLS. Roles created with
-- CREATE ROLE are not. The final block fails the script if a role ended
-- up with a privileged attribute or membership.
--
-- Passwords are read from the environment with psql's \getenv (PostgreSQL 15+ client), so
-- they never appear in `ps` output or in a command line, and are never literals in this file.

\getenv migrator_password PM_MIGRATOR_PASSWORD
\getenv runtime_password PM_APP_PASSWORD
\getenv relay_password PM_RELAY_PASSWORD
\getenv sweeper_password PM_ATTACHMENT_SWEEPER_PASSWORD
\getenv timer_password PM_TIMER_PASSWORD
\getenv auditor_password PM_AUDITOR_PASSWORD
SELECT (:{?migrator_password} AND :{?runtime_password} AND :{?relay_password} AND :{?sweeper_password} AND :{?timer_password} AND :{?auditor_password}) AS have_passwords \gset
\if :have_passwords
\else
  \set ON_ERROR_STOP on
  DO $$ BEGIN RAISE EXCEPTION 'Set PM_MIGRATOR_PASSWORD, PM_APP_PASSWORD, PM_RELAY_PASSWORD, PM_ATTACHMENT_SWEEPER_PASSWORD, PM_TIMER_PASSWORD and PM_AUDITOR_PASSWORD in the environment.'; END $$;
\endif
SELECT (length(:'migrator_password') > 0 AND length(:'runtime_password') > 0
  AND length(:'relay_password') > 0 AND length(:'sweeper_password') > 0
  AND length(:'timer_password') > 0 AND length(:'auditor_password') > 0) AS non_empty \gset
\if :non_empty
\else
  \set ON_ERROR_STOP on
  DO $$ BEGIN RAISE EXCEPTION 'PM_MIGRATOR_PASSWORD, PM_APP_PASSWORD, PM_RELAY_PASSWORD, PM_ATTACHMENT_SWEEPER_PASSWORD, PM_TIMER_PASSWORD and PM_AUDITOR_PASSWORD must not be empty.'; END $$;
\endif

-- Create when missing, then always (re)apply attributes and password: re-running rotates them.
SELECT 'CREATE ROLE pm_migrator LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_migrator') \gexec
SELECT 'CREATE ROLE pm_app LOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_app') \gexec
SELECT 'CREATE ROLE pm_relay LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_relay') \gexec
SELECT 'CREATE ROLE pm_attachment_sweeper LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_attachment_sweeper') \gexec

-- Workflow engine roles (ADR-0014, migration 0011 onwards). pm_workflow_definer owns the two
-- work-item SECURITY DEFINER functions and can never log in. pm_timer is the read-only role of the
-- worker's timer job.
SELECT 'CREATE ROLE pm_workflow_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_workflow_definer') \gexec
SELECT 'CREATE ROLE pm_notification_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_notification_definer') \gexec
SELECT 'CREATE ROLE pm_contract_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_contract_definer') \gexec
SELECT 'CREATE ROLE pm_roster_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_roster_definer') \gexec
SELECT 'CREATE ROLE pm_tender_party NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_tender_party') \gexec
SELECT 'CREATE ROLE pm_chat NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_chat') \gexec
SELECT 'CREATE ROLE pm_bidder NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_bidder') \gexec
SELECT 'CREATE ROLE pm_seal NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_seal') \gexec
SELECT 'CREATE ROLE pm_timer LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_timer') \gexec
SELECT 'CREATE ROLE pm_auditor LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_auditor') \gexec
SELECT 'CREATE ROLE pm_identity NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_identity') \gexec
-- Owns the functions that count the installation's tenants (L-059). Can never log in.
SELECT 'CREATE ROLE pm_installation_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_installation_definer') \gexec
-- Owns the operator's first-administrator function. Can never log in.
SELECT 'CREATE ROLE pm_provisioning_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_provisioning_definer') \gexec

SELECT format(
  'ALTER ROLE pm_migrator WITH LOGIN PASSWORD %L',
  :'migrator_password') \gexec
SELECT format(
  'ALTER ROLE pm_app WITH LOGIN PASSWORD %L',
  :'runtime_password') \gexec
SELECT format(
  'ALTER ROLE pm_relay WITH LOGIN PASSWORD %L',
  :'relay_password') \gexec
SELECT format('ALTER ROLE pm_attachment_sweeper WITH LOGIN PASSWORD %L', :'sweeper_password') \gexec
SELECT format('ALTER ROLE pm_timer WITH LOGIN PASSWORD %L', :'timer_password') \gexec
SELECT format('ALTER ROLE pm_auditor WITH LOGIN PASSWORD %L', :'auditor_password') \gexec

-- Record grants (ADR-0005 Amendment 2, the P-GRT migration). pm_grant_definer owns the grant functions and
-- their schema pm_grants, owns no table and can never log in. Same model as 02-grants.sql.
SELECT 'CREATE ROLE pm_grant_definer NOLOGIN NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pm_grant_definer') \gexec

-- Server-side bounds that hold whatever the client or the pooler does. PgBouncer in
-- transaction mode does not apply a client's `statement_timeout` startup parameter
-- (verified with PgBouncer 1.22; see the runbook), and a transaction left open pins a
-- shared server connection, so both limits live on the role. They apply to every NEW
-- server connection of the role, i.e. also to pooled ones.
ALTER ROLE pm_app SET statement_timeout = '10s';
ALTER ROLE pm_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE pm_relay SET statement_timeout = '10s';
ALTER ROLE pm_relay SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE pm_attachment_sweeper SET statement_timeout = '30s';
ALTER ROLE pm_attachment_sweeper SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE pm_timer SET statement_timeout = '10s';
ALTER ROLE pm_timer SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE pm_auditor SET statement_timeout = '10s';
ALTER ROLE pm_auditor SET idle_in_transaction_session_timeout = '30s';

-- Changing an owner requires being able to SET ROLE to the new owner (PostgreSQL 16+).
GRANT pm_migrator TO CURRENT_USER WITH SET TRUE;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
ALTER SCHEMA public OWNER TO pm_migrator;

-- Only the schema owner may create objects, whatever the server default; the runtime roles may use them.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Keep the project owner able to connect (to re-run this script and to provision), then close the door to everyone else.
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), current_user) \gexec
SELECT format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay, pm_timer, pm_auditor, pm_workflow_definer, pm_attachment_sweeper, pm_grant_definer, pm_identity, pm_installation_definer, pm_provisioning_definer, pm_notification_definer, pm_contract_definer, pm_roster_definer, pm_tender_party, pm_chat, pm_bidder, pm_seal', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay, pm_timer, pm_auditor, pm_workflow_definer, pm_attachment_sweeper, pm_grant_definer, pm_identity, pm_installation_definer, pm_provisioning_definer, pm_notification_definer, pm_contract_definer, pm_roster_definer, pm_tender_party, pm_chat, pm_bidder, pm_seal;
-- The migrator hands the definer functions over (ALTER FUNCTION ... OWNER TO needs SET ROLE).
-- A membership, not a login: nobody can sign in as any definer role.
GRANT pm_workflow_definer TO pm_migrator WITH SET TRUE;
GRANT pm_identity TO pm_migrator WITH SET TRUE;
GRANT pm_installation_definer TO pm_migrator WITH SET TRUE;
GRANT pm_provisioning_definer TO pm_migrator WITH SET TRUE;
GRANT pm_notification_definer TO pm_migrator WITH SET TRUE;
GRANT pm_contract_definer TO pm_migrator WITH SET TRUE;
GRANT pm_roster_definer TO pm_migrator WITH SET TRUE;
GRANT pm_tender_party TO pm_migrator WITH SET TRUE;
GRANT pm_chat TO pm_migrator WITH SET TRUE;
GRANT pm_seal TO pm_migrator WITH SET TRUE;
-- The runtime switches to pm_bidder for a bidder's request and inherits nothing from it.
GRANT pm_bidder TO pm_app WITH INHERIT FALSE, SET TRUE;
-- The grants migration creates its functions as pm_grant_definer (SET LOCAL ROLE), in that role's own schema.
GRANT pm_grant_definer TO pm_migrator WITH SET TRUE;
-- Creating a schema for another role needs SET ROLE to it; held only while the schema is created.
GRANT pm_grant_definer TO CURRENT_USER WITH SET TRUE;
CREATE SCHEMA IF NOT EXISTS pm_grants AUTHORIZATION pm_grant_definer;
SET ROLE pm_grant_definer;
GRANT USAGE ON SCHEMA pm_grants TO pm_app;
RESET ROLE;
REVOKE pm_grant_definer FROM CURRENT_USER;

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
  WHERE rolname IN ('pm_app', 'pm_migrator', 'pm_relay', 'pm_timer', 'pm_auditor', 'pm_workflow_definer', 'pm_attachment_sweeper', 'pm_grant_definer', 'pm_identity', 'pm_installation_definer', 'pm_provisioning_definer', 'pm_notification_definer', 'pm_contract_definer', 'pm_roster_definer', 'pm_tender_party', 'pm_chat', 'pm_bidder', 'pm_seal')
    AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'role(s) with privileged attributes: %', offender;
  END IF;

  SELECT string_agg(r.rolname || ' in ' || g.rolname, ', ') INTO offender
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.member
  JOIN pg_roles g ON g.oid = m.roleid
  WHERE r.rolname IN ('pm_app', 'pm_migrator', 'pm_relay', 'pm_timer', 'pm_auditor', 'pm_workflow_definer', 'pm_attachment_sweeper', 'pm_grant_definer', 'pm_identity', 'pm_installation_definer', 'pm_provisioning_definer', 'pm_notification_definer', 'pm_contract_definer', 'pm_roster_definer', 'pm_tender_party', 'pm_chat', 'pm_bidder', 'pm_seal')
    -- The runtime may switch to pm_bidder, and only switch.
    AND NOT (r.rolname = 'pm_app' AND g.rolname = 'pm_bidder' AND NOT m.inherit_option AND m.set_option)
    -- pm_migrator hands the definer functions their owners.
    AND NOT (r.rolname = 'pm_migrator'
      AND g.rolname = ANY (ARRAY['pm_workflow_definer', 'pm_grant_definer', 'pm_identity', 'pm_installation_definer', 'pm_provisioning_definer', 'pm_notification_definer', 'pm_contract_definer', 'pm_roster_definer', 'pm_tender_party', 'pm_chat', 'pm_seal']));
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected role membership: %', offender;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_identity' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_identity must be NOLOGIN';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_notification_definer' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_notification_definer must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_contract_definer' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_contract_definer must be NOLOGIN';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_roster_definer' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_roster_definer must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_tender_party' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_tender_party must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_chat' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_chat must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_bidder' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_bidder must be NOLOGIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_seal' AND rolcanlogin) THEN
    RAISE EXCEPTION 'pm_seal must be NOLOGIN';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba
    WHERE d.datname = current_database() AND r.rolname = 'pm_migrator'
  ) THEN
    RAISE EXCEPTION 'pm_migrator does not own the database';
  END IF;

  -- A GRANT by a role without the right to grant only warns, so check the result.
  SELECT string_agg(rolname, ', ') INTO offender
  FROM pg_roles
  WHERE rolname IN ('pm_app', 'pm_migrator', 'pm_relay', 'pm_timer', 'pm_auditor', 'pm_workflow_definer', 'pm_attachment_sweeper', 'pm_grant_definer', 'pm_identity', 'pm_installation_definer', 'pm_provisioning_definer', 'pm_notification_definer', 'pm_contract_definer', 'pm_roster_definer', 'pm_tender_party', 'pm_chat', 'pm_bidder', 'pm_seal')
    AND NOT (has_database_privilege(oid, current_database(), 'CONNECT')
             AND has_schema_privilege(oid, 'public', 'USAGE'));
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'role(s) without CONNECT on the database or USAGE on schema public: %', offender;
  END IF;
END
$check$;

\echo 'OK: pm_migrator owns the database; no role has BYPASSRLS; the definer roles cannot log in.'
