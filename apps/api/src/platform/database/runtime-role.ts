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
      where r.rolname in ('pm_timer', 'pm_workflow_definer') and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_workflow_role,
    exists (
      select 1 from logins l, pg_roles r
      where r.rolname = 'pm_notification_definer' and pg_has_role(l.name, r.oid, 'MEMBER')
    ) as is_notification_role
`;

interface RuntimeRoleRow {
  is_superuser: boolean;
  bypasses_row_security: boolean;
  owns_application_tables: boolean;
  is_event_relay: boolean;
  is_workflow_role: boolean;
  is_notification_role: boolean;
}

const REFUSED: Readonly<Record<keyof RuntimeRoleRow, string>> = {
  is_superuser: 'is a superuser or a member of one',
  bypasses_row_security: 'has BYPASSRLS or is a member of a role that has it',
  owns_application_tables: 'owns application tables or is a member of their owner',
  is_event_relay: 'is the event relay role or a member of it',
  is_workflow_role: 'is a workflow engine role (timer or definer) or a member of one',
  is_notification_role: 'is the notification definer role or a member of it',
};

/** The login is one row-level security does not fully bind. The message never holds the URL. */
export class PrivilegedRuntimeRoleError extends Error {
  readonly code = 'PRIVILEGED_RUNTIME_ROLE';

  constructor(readonly reasons: readonly string[]) {
    super(
      `Refusing to serve: the database login in DATABASE_URL ${reasons.join('; ')}. ` +
        'Connect as the restricted runtime role (pm_app).',
    );
    this.name = 'PrivilegedRuntimeRoleError';
  }
}

/** The catalog could not be read, so nothing is known about the login. */
export class RuntimeRoleUnverifiedError extends Error {
  readonly code = 'RUNTIME_ROLE_UNVERIFIED';

  constructor(cause: unknown) {
    const code = (cause as { code?: unknown } | null)?.code;
    super(
      'Refusing to serve: could not verify the database login in DATABASE_URL' +
        `${typeof code === 'string' ? ` (${code})` : ''}. Check that the database is reachable.`,
      { cause },
    );
    this.name = 'RuntimeRoleUnverifiedError';
  }
}

export async function assertRestrictedRuntimeRole(pool: pg.Pool): Promise<void> {
  let row: RuntimeRoleRow | undefined;
  try {
    ({
      rows: [row],
    } = await pool.query<RuntimeRoleRow>(RUNTIME_ROLE_QUERY));
  } catch (error) {
    throw new RuntimeRoleUnverifiedError(error);
  }
  if (row === undefined) {
    throw new RuntimeRoleUnverifiedError(undefined);
  }
  const found = row;
  const reasons = (Object.keys(REFUSED) as (keyof RuntimeRoleRow)[])
    .filter((key) => found[key])
    .map((key) => REFUSED[key]);
  if (reasons.length > 0) {
    throw new PrivilegedRuntimeRoleError(reasons);
  }
}
