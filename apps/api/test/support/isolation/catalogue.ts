import type pg from 'pg';
import type { IsolationViolation } from './types.js';

/**
 * A principal the application can connect as (or PUBLIC) together with one role whose rights it can
 * use: itself, or any role it is a member of, with or without INHERIT.
 */
export interface Reach {
  readonly principal: string;
  readonly role: string;
}

/** What every rule needs: the pool, and who the application can act as. */
export interface CatalogueContext {
  readonly pool: pg.Pool;
  /** Login roles the application uses; never the schema owner. */
  readonly runtimeRoles: readonly string[];
  /**
   * Rights reachable by the runtime roles and by PUBLIC. Superusers are left out, as logins and as
   * memberships, so that each is reported once, by the role rule, and not once per object.
   */
  readonly reach: readonly Reach[];
}

export const PUBLIC = 'public';

/**
 * SQL condition selecting every schema that is not PostgreSQL's own, for a catalogue query that
 * exposes `nspname`.
 */
export const APPLICATION_SCHEMA = `n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname not like 'pg\\_%'`;

/** `pg_authid.oid` of the superuser that created the cluster; it is infrastructure, not a login of ours. */
const BOOTSTRAP_SUPERUSER = 10;

/** The two parameters of `with reach as (select * from unnest($1::text[], $2::text[]) ...)`. */
export function reachParameters(context: CatalogueContext): [string[], string[]] {
  return [context.reach.map((r) => r.principal), context.reach.map((r) => r.role)];
}

export const REACH_CTE = `reach(principal, role) as (select * from unnest($1::text[], $2::text[]))`;

export async function loadContext(
  pool: pg.Pool,
  options: { readonly ownerRole: string; readonly runtimeRoles: readonly string[] },
): Promise<CatalogueContext> {
  // Every other login in the cluster counts as a runtime role, so a new one is checked unasked.
  const logins = await pool.query<{ rolname: string }>(
    `select rolname from pg_roles
      where rolname = any ($1::text[]) or (rolcanlogin and oid <> $3 and rolname <> $2)
      order by 1`,
    [options.runtimeRoles, options.ownerRole, BOOTSTRAP_SUPERUSER],
  );
  const runtimeRoles = logins.rows.map((row) => row.rolname);
  const memberships = await pool.query<Reach>(
    `select login.rolname as principal, role.rolname as role
       from pg_roles login
       join pg_roles role on pg_has_role(login.oid, role.oid, 'MEMBER')
      where login.rolname = any ($1::text[]) and not login.rolsuper and not role.rolsuper
      order by 1, 2`,
    [runtimeRoles],
  );
  return {
    pool,
    runtimeRoles,
    reach: [...memberships.rows, { principal: PUBLIC, role: PUBLIC }],
  };
}

export function missingRoleViolations(
  context: CatalogueContext,
  declared: readonly string[],
): IsolationViolation[] {
  return declared
    .filter((role) => !context.runtimeRoles.includes(role))
    .map((role) => ({
      object: role,
      rule: 'runtime-role-missing',
      detail: `declared as a runtime role but not in the database: create it in the roles script or remove it from the list`,
    }));
}
