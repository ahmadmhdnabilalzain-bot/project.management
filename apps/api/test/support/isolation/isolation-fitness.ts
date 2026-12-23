import type pg from 'pg';
import { RLS_ALLOWLIST, RLS_ALLOWLIST_GRANTS } from '../rls-fitness.js';
import { loadContext, missingRoleViolations } from './catalogue.js';
import { defaultPrivilegeViolations } from './default-privilege-rules.js';
import { DEFINER_REGISTRY } from './definer-registry.js';
import { definerViolations } from './definer-rules.js';
import {
  allowlistedTableViolations,
  dangerousPrivilegeViolations,
  foreignTableViolations,
  materialisedViewViolations,
  sequenceViolations,
  viewViolations,
} from './relation-rules.js';
import {
  createViolations,
  ownedObjectViolations,
  privateSchemaViolations,
  privilegedRoleViolations,
} from './role-rules.js';
import type { DefinerEntry, IsolationViolation } from './types.js';

export type { DefinerEntry, IsolationRule, IsolationViolation } from './types.js';

/** The role that owns the schema and runs migrations; the application never connects as it. */
export const OWNER_ROLE = 'pm_migrator';

/** Logins the application uses. Any other non-superuser login in the cluster is checked too. */
const RUNTIME_ROLES = ['pm_app', 'pm_relay', 'pm_timer', 'pm_auditor'];

export interface IsolationOptions {
  readonly definers?: readonly DefinerEntry[];
  readonly runtimeRoles?: readonly string[];
  /** "schema.table" -> reason, for tables without row-level security. */
  readonly noRlsTables?: Readonly<Record<string, string>>;
  /** "schema.table" -> the only grants it may carry, as "role:PRIVILEGE(column)". */
  readonly noRlsGrants?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Catalogue rules for the ways around row-level security (threat T-13). Companies on a project
 * share one installation and database and must be kept apart there. These rules complement `findRlsViolations` and `findTableClassViolations`, which check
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
    ...(await dangerousPrivilegeViolations(context)),
    ...(await materialisedViewViolations(context)),
    ...(await viewViolations(context)),
    ...(await foreignTableViolations(context)),
    ...(await sequenceViolations(context)),
    ...(await allowlistedTableViolations(
      context,
      noRlsTables,
      options.noRlsGrants ?? RLS_ALLOWLIST_GRANTS,
    )),
    ...(await defaultPrivilegeViolations(context)),
    ...(await definerViolations(context, options.definers ?? DEFINER_REGISTRY)),
    ...(await privilegedRoleViolations(context)),
    ...(await ownedObjectViolations(context)),
    ...(await createViolations(context)),
    ...(await privateSchemaViolations(context)),
  ];
  return found.sort((a, b) => a.object.localeCompare(b.object) || a.rule.localeCompare(b.rule));
}
