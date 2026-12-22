-- Runs once, as the Postgres superuser, after 01-roles.sql when the database volume is first
-- created. The integration tests execute this same file, so local dev, CI and tests share one
-- role model. Area: record-level party grants (ADR-0005 Amendment 2, leader ruling section 3).
--
-- pm_grant_definer owns the SECURITY DEFINER functions that write `record_party_grant`
-- (grant_record_access, revoke_record_access). It is NOLOGIN, NOBYPASSRLS, owns no table, and
-- holds only the grants the P-GRT migration gives it, so row-level security and every WITH CHECK
-- apply to it inside those functions.
--
-- It owns the schema `pm_grants`, which holds the grant functions and helpers. A schema of its
-- own lets the migration create those functions as this role (SET LOCAL ROLE) without giving
-- the role CREATE on `public`. Neon and the Helm chart run this same SQL, never a console.

CREATE ROLE pm_grant_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- Lets migrations run as the definer role for the statements that create its functions.
GRANT pm_grant_definer TO pm_migrator;

CREATE SCHEMA pm_grants AUTHORIZATION pm_grant_definer;
GRANT USAGE ON SCHEMA public TO pm_grant_definer;
GRANT USAGE ON SCHEMA pm_grants TO pm_app;
