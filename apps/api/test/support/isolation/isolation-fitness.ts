import type pg from 'pg';
import { RLS_ALLOWLIST, RLS_TENANT_COLUMNS } from '../rls-fitness.js';
import { loadContext, missingRoleViolations } from './catalogue.js';
import { defaultPrivilegeViolations } from './default-privilege-rules.js';
import { DEFINER_REGISTRY } from './definer-registry.js';
import { definerViolations } from './definer-rules.js';
import { foreignKeyViolations } from './foreign-key-rules.js';
import {
  allowlistedTableViolations,
  dangerousPrivilegeViolations,
  foreignTableViolations,
  materialisedViewViolations,
  sequenceViolations,
  viewViolations,
} from './relation-rules.js';
import {
  ownedObjectViolations,
  privilegedRoleViolations,
  schemaCreateViolations,
} from './role-rules.js';
import type { DefinerEntry, IsolationViolation } from './types.js';

export type { DefinerEntry, IsolationRule, IsolationViolation } from './types.js';

/** The role that owns the schema and runs migrations; the application never connects as it. */
const OWNER_ROLE = 'pm_migrator';

/** Logins the application uses. Any other non-superuser login in the cluster is checked too. */
const RUNTIME_ROLES = ['pm_app', 'pm_relay'];

export interface IsolationOptions {
  readonly definers?: readonly DefinerEntry[];
  readonly runtimeRoles?: readonly string[];
  /** "schema.table" -> reason, for tables without row-level security. */
  readonly noRlsTables?: Readonly<Record<string, string>>;
}

/**
 * Catalogue rules for the ways around row-level security (threat T-13; all tenants share one
 * server, L-055). They complement `findRlsViolations` and `findTableClassViolations`, which check
 * tables and their policies. Every application schema of the live database is scanned.
 *
 * Violations are ordered by object, then rule.
 */
export async function findIsolationViolations(
  pool: pg.Pool,
  options: IsolationOptions = {},
): Promise<IsolationViolation[]> {
  const declared = options.runtimeRoles ?? RUNTIME_ROLES;
  const noRlsTables = options.noRlsTables ?? RLS_ALLOWLIST;
  const context = await loadContext(pool, { ownerRole: OWNER_ROLE, runtimeRoles: declared });

  // One at a time: the callers' pools are small.
  const found = [
    ...missingRoleViolations(context, declared),
    ...(await foreignKeyViolations(context, RLS_TENANT_COLUMNS)),
    ...(await dangerousPrivilegeViolations(context)),
    ...(await materialisedViewViolations(context)),
    ...(await viewViolations(context)),
    ...(await foreignTableViolations(context)),
    ...(await sequenceViolations(context)),
    ...(await allowlistedTableViolations(context, noRlsTables)),
    ...(await defaultPrivilegeViolations(context)),
    ...(await definerViolations(context, options.definers ?? DEFINER_REGISTRY)),
    ...(await privilegedRoleViolations(context)),
    ...(await ownedObjectViolations(context)),
    ...(await schemaCreateViolations(context)),
  ];
  return found.sort((a, b) => a.object.localeCompare(b.object) || a.rule.localeCompare(b.rule));
}
