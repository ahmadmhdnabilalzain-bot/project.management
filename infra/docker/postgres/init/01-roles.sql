-- Runs once, as the Postgres superuser, when the database volume is first created.
-- The integration tests execute this same file, so local dev, CI and tests share
-- one role model (ADR-0005).
--
-- Four roles, deliberately different:
--   pm_migrator  owns the schema and runs migrations. Never used by the running app.
--   pm_app       the runtime role. No BYPASSRLS, not an owner, no DDL rights, so
--                row-level security always applies to it.
--   pm_relay     the event relay (ADR-0013). No BYPASSRLS either; see below.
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
-- Owner of the identity lookup function (ADR-0005 Amendment 1, ADR-0011 D7). NOLOGIN, owns no table,
-- not BYPASSRLS: it reaches `identity` only through the policy and grant that name it. The
-- migration owner joins it so the auth-session migration can hand the function over.
CREATE ROLE pm_identity NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_identity TO pm_migrator;

-- The workflow timer tick (ADR-0014 D4): finds due timers across tenants through its own
-- read-only policy on workflow_timer and holds no privilege on any other table.
CREATE ROLE pm_timer LOGIN PASSWORD 'pm_timer_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- The daily verification of the audit chain (threat model D-09): it reads the audit log of the
-- tenant it names and writes nothing.
CREATE ROLE pm_auditor LOGIN PASSWORD 'pm_auditor_dev'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- Owner of the workflow work-item SECURITY DEFINER functions (leader ruling R10): NOLOGIN, so
-- nobody can connect as it, and it holds privileges on the work-item tables only.
CREATE ROLE pm_workflow_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
-- The migrator hands function ownership to it (ALTER FUNCTION ... OWNER TO needs SET ROLE on the
-- new owner), so it is a member; the definer role is not a member of anything.
GRANT pm_workflow_definer TO pm_migrator;

-- Owner of the installation functions, which count tenants (L-059). NOLOGIN, like the role above,
-- and pm_migrator is a member for the same reason.
CREATE ROLE pm_installation_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_installation_definer TO pm_migrator;

-- Owner of the functions an operator runs to get into an installation. NOLOGIN; pm_migrator, which
-- is what runs them, is a member so that migrations can hand them over.
CREATE ROLE pm_provisioning_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_provisioning_definer TO pm_migrator;

-- Owner of the function that tells the notification planner who muted a class (ADR-0015): NOLOGIN,
-- and it may only read the preference columns that answer that.
CREATE ROLE pm_notification_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_notification_definer TO pm_migrator;

-- Owner of the functions that write contract parties (ADR-0005 Amendment 4, RULINGS §6): NOLOGIN,
-- and it reaches the contract tables and reads participants only.
CREATE ROLE pm_contract_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_contract_definer TO pm_migrator;

-- Owner of the function that counts the people deployed on a project, under the small-count rule
-- (named-people-privacy.md section 5): NOLOGIN, and it may read no name.
CREATE ROLE pm_roster_definer NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_roster_definer TO pm_migrator;

-- Owner of the functions that write and read tender membership (tender design 4.2): NOLOGIN, and it
-- reaches tender_party only.
CREATE ROLE pm_tender_party NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_tender_party TO pm_migrator;

-- Owner of the functions that answer who is a member of a conversation, and of the triggers that
-- say who may be admitted (ADR-0020, RULINGS section 3): NOLOGIN.
CREATE ROLE pm_chat NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_chat TO pm_migrator;

-- Owner of the function that seals a bid (tender design 4.5): NOLOGIN, and nothing switches to it.
CREATE ROLE pm_seal NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_seal TO pm_migrator;

-- What an invited bidder reads as (tender design 4.2): NOLOGIN. The runtime role may only switch to
-- it (SET LOCAL ROLE) and inherits nothing from it, so its policies never widen pm_app.
CREATE ROLE pm_bidder NOLOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT pm_bidder TO pm_app WITH INHERIT FALSE, SET TRUE;

SELECT format('ALTER DATABASE %I OWNER TO pm_migrator', current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO pm_app, pm_relay, pm_timer, pm_auditor, pm_attachment_sweeper, pm_installation_definer, pm_provisioning_definer, pm_notification_definer, pm_contract_definer, pm_roster_definer, pm_tender_party, pm_chat, pm_bidder, pm_seal', current_database()) \gexec

ALTER SCHEMA public OWNER TO pm_migrator;
-- Defence in depth: only the schema owner may create objects, whatever the server default.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pm_app, pm_relay, pm_timer, pm_auditor, pm_attachment_sweeper, pm_identity, pm_installation_definer, pm_provisioning_definer, pm_notification_definer, pm_contract_definer, pm_roster_definer, pm_tender_party, pm_chat, pm_bidder, pm_seal;
