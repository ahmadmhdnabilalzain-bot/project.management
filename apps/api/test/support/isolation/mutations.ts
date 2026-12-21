import type { IsolationRule } from './types.js';

// One bad object per case, created in the real migrated schema, with the violations it must
// produce. Victims are tables that hold the rows of several companies.

export const DROP_PROBE = 'drop function public.probe_definer';

export interface Mutation {
  readonly name: string;
  readonly setup: string;
  readonly teardown: string;
  readonly expected: readonly (readonly [IsolationRule, string])[];
}

/** A correctly hardened definer; each case below breaks one property of it. */
export const definer = (name: string, args = '', path = 'pg_catalog, pg_temp') =>
  `create function public.${name}(${args}) returns void language sql security definer
     set search_path = ${path} as 'select';
   alter function public.${name} owner to pm_migrator;
   revoke all on function public.${name} from public;
   grant execute on function public.${name} to pm_app;`;

export const MUTATIONS: readonly Mutation[] = [
  {
    name: 'TRUNCATE granted to the runtime role',
    setup: 'grant truncate on public.participants to pm_app',
    teardown: 'revoke truncate on public.participants from pm_app',
    expected: [['dangerous-relation-privilege', 'public.participants']],
  },
  {
    name: 'REFERENCES granted on one column',
    setup: 'grant references (id) on public.participants to pm_app',
    teardown: 'revoke references (id) on public.participants from pm_app',
    expected: [['dangerous-relation-privilege', 'public.participants']],
  },
  {
    name: 'TRIGGER granted to PUBLIC',
    setup: 'grant trigger on public.participants to public',
    teardown: 'revoke trigger on public.participants from public',
    expected: [['dangerous-relation-privilege', 'public.participants']],
  },
  {
    name: 'TRUNCATE reached through a role membership that does not inherit',
    setup: `create role probe_group nologin;
            grant truncate on public.participants to probe_group;
            grant probe_group to pm_app with inherit false`,
    teardown: `revoke truncate on public.participants from probe_group; drop role probe_group`,
    expected: [['dangerous-relation-privilege', 'public.participants']],
  },
  {
    name: 'a materialised view readable by the runtime role',
    setup: `create materialized view public.probe_mv as select organisation_id from public.participants;
            grant select on public.probe_mv to pm_app`,
    teardown: 'drop materialized view public.probe_mv',
    expected: [['materialised-view-readable', 'public.probe_mv']],
  },
  {
    name: 'a readable view without security_invoker',
    setup: `create view public.probe_view as select organisation_id from public.participants;
            grant select on public.probe_view to pm_app`,
    teardown: 'drop view public.probe_view',
    expected: [['view-without-security-invoker', 'public.probe_view']],
  },
  {
    name: 'a foreign table granted to the runtime role',
    setup: `create foreign data wrapper probe_fdw;
            create server probe_server foreign data wrapper probe_fdw;
            create foreign table public.probe_remote (tenant_id uuid) server probe_server;
            grant select on public.probe_remote to pm_app`,
    teardown: 'drop foreign data wrapper probe_fdw cascade',
    expected: [['foreign-table-granted', 'public.probe_remote']],
  },
  {
    name: 'a sequence the runtime role can rewind',
    setup: 'grant update on sequence public.outbox_event_seq_seq to pm_app',
    teardown: 'revoke update on sequence public.outbox_event_seq_seq from pm_app',
    expected: [['sequence-privilege', 'public.outbox_event_seq_seq']],
  },
  {
    name: 'a grant on the allow-listed table without RLS',
    setup: 'grant select on public.identity_tenant to pm_app',
    teardown: 'revoke select on public.identity_tenant from pm_app',
    expected: [['allowlisted-table-granted', 'public.identity_tenant']],
  },
  {
    name: 'a grant beyond the reviewed ones on an allow-listed table',
    setup: 'grant delete on public.session_key to pm_app',
    teardown: 'revoke delete on public.session_key from pm_app',
    expected: [['allowlisted-table-granted', 'public.session_key']],
  },
  {
    name: 'a whole-table grant where only one column was reviewed',
    setup: 'grant update on public.session_key to pm_app',
    // Revoking the table privilege revokes the column privilege too, so it is granted again.
    teardown:
      'revoke update on public.session_key from pm_app; grant update (retired_at) on public.session_key to pm_app',
    expected: [['allowlisted-table-granted', 'public.session_key']],
  },
  {
    name: 'a reviewed grant given to another runtime role',
    setup: 'grant select on public.session_key to pm_relay',
    teardown: 'revoke select on public.session_key from pm_relay',
    expected: [['allowlisted-table-granted', 'public.session_key']],
  },
  {
    name: 'a column grant on the allow-listed table',
    setup: 'grant update (tenant_id) on public.identity_tenant to pm_relay',
    teardown: 'revoke update (tenant_id) on public.identity_tenant from pm_relay',
    expected: [['allowlisted-table-granted', 'public.identity_tenant']],
  },
  {
    name: 'a default privilege that would grant every new table',
    setup: `alter default privileges for role pm_migrator in schema public
              grant select on tables to pm_app`,
    teardown: `alter default privileges for role pm_migrator in schema public
                 revoke select on tables from pm_app`,
    expected: [['default-privilege-grant', 'tables created by pm_migrator in public']],
  },
  {
    name: 'an unlisted definer with no pinned search_path and PUBLIC execute',
    setup: `create function public.probe_definer() returns void language sql security definer
              as 'select'`,
    teardown: DROP_PROBE,
    expected: [
      ['definer-public-execute', 'public.probe_definer()'],
      ['definer-search-path', 'public.probe_definer()'],
      ['definer-unlisted', 'public.probe_definer()'],
    ],
  },
  {
    name: 'an unlisted definer that is otherwise hardened',
    setup: definer('probe_definer'),
    teardown: DROP_PROBE,
    expected: [['definer-unlisted', 'public.probe_definer()']],
  },
  {
    name: 'a runtime role that owns an object',
    setup: `create type public.probe_kind as enum ('a'); alter type public.probe_kind owner to pm_app`,
    teardown: 'drop type public.probe_kind',
    expected: [['runtime-role-owns-object', 'type public.probe_kind']],
  },
  {
    name: 'a runtime role with BYPASSRLS',
    setup: 'alter role pm_app bypassrls',
    teardown: 'alter role pm_app nobypassrls',
    expected: [['runtime-role-privileged', 'pm_app']],
  },
  {
    name: 'a runtime role that can become a superuser through membership',
    setup: `create role probe_super superuser nologin;
            grant probe_super to pm_relay with inherit false`,
    teardown: 'drop role probe_super',
    expected: [['runtime-role-privileged', 'pm_relay']],
  },
  {
    name: 'a runtime role that may create objects in a schema',
    setup: 'grant create on schema public to pm_app',
    teardown: 'revoke create on schema public from pm_app',
    expected: [['runtime-role-can-create', 'public']],
  },
  {
    name: 'a superuser login that is not the bootstrap superuser',
    setup: 'create role probe_admin superuser login',
    teardown: 'drop role probe_admin',
    expected: [['runtime-role-privileged', 'probe_admin']],
  },
  ...['createrole', 'createdb', 'replication'].map((attribute) => ({
    name: `a runtime role with ${attribute.toUpperCase()}`,
    setup: `alter role pm_app ${attribute}`,
    teardown: `alter role pm_app no${attribute}`,
    expected: [['runtime-role-privileged', 'pm_app']] as const,
  })),
  ...['pg_execute_server_program', 'pg_read_server_files', 'pg_write_server_files'].map((role) => ({
    name: `a runtime role in ${role}`,
    setup: `grant ${role} to pm_app with inherit false`,
    teardown: `revoke ${role} from pm_app`,
    expected: [['runtime-role-privileged', 'pm_app']] as const,
  })),
  {
    name: 'a runtime role that may create schemas in the database',
    setup: 'grant create on database pm to pm_app',
    teardown: 'revoke create on database pm from pm_app',
    expected: [['runtime-role-can-create', 'pm']],
  },
  {
    name: 'USAGE on the migration bookkeeping schema',
    setup: 'grant usage on schema drizzle to pm_app',
    teardown: 'revoke usage on schema drizzle from pm_app',
    expected: [['runtime-role-uses-private-schema', 'drizzle']],
  },
  {
    name: 'a grant on a table of the migration bookkeeping schema',
    setup: 'grant truncate on drizzle.__drizzle_migrations to pm_app',
    teardown: 'revoke truncate on drizzle.__drizzle_migrations from pm_app',
    expected: [['dangerous-relation-privilege', 'drizzle.__drizzle_migrations']],
  },
];
