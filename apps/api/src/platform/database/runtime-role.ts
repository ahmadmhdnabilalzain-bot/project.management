import type pg from 'pg';

/**
 * Row-level security is the tenant boundary (ADR-0005), so the runtime login must be one it binds.
 * This asks the catalog, not the URL: a login can be privileged under any name, directly or
 * through a role it belongs to. `session_user` is checked too, because it can always be restored.
 */
const RUNTIME_ROLE_QUERY = `
  with logins as (select distinct unnest(array[current_user, session_user]) as name)
  select
    exists (
      select 1 from logins l, pg_roles r
      where r.rolsuper and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_superuser,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolbypassrls and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as bypasses_row_security,
    exists (
      select 1 from logins l, pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f')
        and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
        and pg_has_role(l.name, c.relowner, 'MEMBER')
    ) as owns_application_tables,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_relay' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_event_relay,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_workflow_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_workflow_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_timer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_workflow_timer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname not in (l.name, 'pm_timer') and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as holds_other_roles,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_auditor' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_auditor,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname not in (l.name, 'pm_auditor') and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as holds_roles_besides_auditor,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_installation_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_installation_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_grant_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_grant_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_notification_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_notification_role,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_contract_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_contract_role,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_identity' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_identity_role,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_roster_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_roster_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_tender_party' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_tender_party,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_seal' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_seal_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_chat' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_chat_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_bidder' and pg_has_role(l.name, r.oid, 'USAGE')
    ) as inherits_bidder,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_provisioning_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_provisioning_definer,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_app' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_app_runtime,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_attachment_sweeper' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_attachment_sweeper,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname not in (l.name, 'pm_attachment_sweeper')
        and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as holds_roles_besides_sweeper
`;

interface RuntimeRoleRow {
  is_superuser: boolean;
  bypasses_row_security: boolean;
  owns_application_tables: boolean;
  is_event_relay: boolean;
  is_workflow_definer: boolean;
  is_workflow_timer: boolean;
  holds_other_roles: boolean;
  is_auditor: boolean;
  holds_roles_besides_auditor: boolean;
  is_installation_definer: boolean;
  is_grant_definer: boolean;
  is_notification_role: boolean;
  is_contract_role: boolean;
  is_identity_role: boolean;
  is_roster_definer: boolean;
  is_tender_party: boolean;
  is_seal_definer: boolean;
  is_chat_definer: boolean;
  inherits_bidder: boolean;
  is_provisioning_definer: boolean;
  is_app_runtime: boolean;
  is_attachment_sweeper: boolean;
  holds_roles_besides_sweeper: boolean;
}

/** Which process is connecting. Each has exactly one kind of login. */
export type RuntimeLogin = 'app' | 'relay' | 'timer' | 'sweeper' | 'audit';

type Rule = readonly [(row: RuntimeRoleRow) => boolean, string];

/** No process may connect with a login that steps around row-level security. */
const NEVER_ALLOWED: readonly Rule[] = [
  [(row) => row.is_superuser, 'is a superuser or a member of one'],
  [(row) => row.bypasses_row_security, 'has BYPASSRLS or is a member of a role that has it'],
  [(row) => row.owns_application_tables, 'owns application tables or is a member of their owner'],
  [(row) => row.is_workflow_definer, 'is the workflow definer role or a member of it'],
  [
    (row) => row.is_installation_definer,
    'is the installation definer role, which sees every tenant, or a member of it',
  ],
  [(row) => row.is_grant_definer, 'is the record-grant definer role or a member of it'],
  [(row) => row.is_notification_role, 'is the notification definer role or a member of it'],
  [(row) => row.is_contract_role, 'is the contract definer role or a member of it'],
  [(row) => row.is_identity_role, 'is the identity lookup role or a member of it'],
  [(row) => row.is_roster_definer, 'is the roster definer role or a member of it'],
  [(row) => row.is_tender_party, 'is the tender membership role or a member of it'],
  [(row) => row.is_seal_definer, 'is the bid sealing role or a member of it'],
  [(row) => row.is_chat_definer, 'is the chat definer role or a member of it'],
  [
    (row) => row.inherits_bidder,
    'inherits the bidder role, whose policies would widen what it reads',
  ],
  [(row) => row.is_provisioning_definer, 'is the provisioning definer role or a member of it'],
];

/** Only the timer job's own connection may be `pm_timer`. */
const NOT_THE_TIMER: Rule = [
  (row) => row.is_workflow_timer,
  'is the workflow timer role or a member of it',
];

/** The sweeper's role reads pending uploads of every tenant: only its own process may hold it. */
const NOT_THE_SWEEPER: Rule = [
  (row) => row.is_attachment_sweeper,
  'is the attachment sweeper role or a member of it',
];

const LOGINS: Readonly<
  Record<RuntimeLogin, { variable: string; advice: string; rules: readonly Rule[] }>
> = {
  app: {
    variable: 'DATABASE_URL',
    advice: 'Connect as the restricted runtime role (pm_app).',
    rules: [
      NOT_THE_TIMER,
      NOT_THE_SWEEPER,
      [(row) => row.is_event_relay, 'is the event relay role or a member of it'],
    ],
  },
  relay: {
    variable: 'EVENTS_RELAY_DATABASE_URL',
    advice: 'Connect as the event relay role (pm_relay).',
    rules: [
      [(row) => !row.is_event_relay, 'is not the event relay role'],
      [(row) => row.is_app_runtime, 'also holds the runtime role (pm_app)'],
      NOT_THE_TIMER,
      NOT_THE_SWEEPER,
    ],
  },
  timer: {
    variable: 'WORKFLOW_TIMER_DATABASE_URL',
    advice: 'Connect as the workflow timer role (pm_timer).',
    rules: [
      [(row) => !row.is_workflow_timer, 'is not the workflow timer role'],
      [(row) => row.holds_other_roles, 'also holds another role besides pm_timer'],
    ],
  },
  audit: {
    variable: 'AUDIT_VERIFY_DATABASE_URL',
    advice: 'Connect as the audit verification role (pm_auditor).',
    rules: [
      [(row) => !row.is_auditor, 'is not the audit verification role'],
      [(row) => row.holds_roles_besides_auditor, 'also holds another role besides pm_auditor'],
    ],
  },
  sweeper: {
    variable: 'ATTACHMENT_SWEEPER_DATABASE_URL',
    advice: 'Connect as the attachment sweeper role (pm_attachment_sweeper).',
    rules: [
      [(row) => !row.is_attachment_sweeper, 'is not the attachment sweeper role'],
      [
        (row) => row.holds_roles_besides_sweeper,
        'also holds another role besides pm_attachment_sweeper',
      ],
    ],
  },
};

/** The login is not one this process may use. The message never holds the URL. */
export class PrivilegedRuntimeRoleError extends Error {
  readonly code = 'PRIVILEGED_RUNTIME_ROLE';

  constructor(
    readonly reasons: readonly string[],
    login: RuntimeLogin = 'app',
  ) {
    const { variable, advice } = LOGINS[login];
    super(`Refusing to serve: the database login in ${variable} ${reasons.join('; ')}. ${advice}`);
    this.name = 'PrivilegedRuntimeRoleError';
  }
}

/** The catalog could not be read, so nothing is known about the login. */
export class RuntimeRoleUnverifiedError extends Error {
  readonly code = 'RUNTIME_ROLE_UNVERIFIED';

  constructor(cause: unknown, login: RuntimeLogin = 'app') {
    const code = (cause as { code?: unknown } | null)?.code;
    super(
      `Refusing to serve: could not verify the database login in ${LOGINS[login].variable}` +
        `${typeof code === 'string' ? ` (${code})` : ''}. Check that the database is reachable.`,
      { cause },
    );
    this.name = 'RuntimeRoleUnverifiedError';
  }
}

export async function assertRestrictedRuntimeRole(
  pool: pg.Pool,
  login: RuntimeLogin = 'app',
): Promise<void> {
  let row: RuntimeRoleRow | undefined;
  try {
    ({
      rows: [row],
    } = await pool.query<RuntimeRoleRow>(RUNTIME_ROLE_QUERY));
  } catch (error) {
    throw new RuntimeRoleUnverifiedError(error, login);
  }
  if (row === undefined) {
    throw new RuntimeRoleUnverifiedError(undefined, login);
  }
  const found = row;
  const reasons = [...NEVER_ALLOWED, ...LOGINS[login].rules]
    .filter(([applies]) => applies(found))
    .map(([, reason]) => reason);
  if (reasons.length > 0) {
    throw new PrivilegedRuntimeRoleError(reasons, login);
  }
}
