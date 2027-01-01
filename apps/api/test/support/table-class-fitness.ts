import { findConClassViolations, type ConClassRule } from './con-class-fitness.js';
import type pg from 'pg';
import type { TableClass } from '../../src/platform/database/table-classes.js';
import {
  CLASS_RESTRICTIVE_POLICY,
  PROJECT_SCOPED_CLASSES,
  REVIEWED_TABLE_CLASSES,
  UNCLASSIFIED_PENDING,
} from './reviewed-table-classes.js';
import { GLOBAL_ROLE_BOUND_TABLES, RLS_ALLOWLIST } from './rls-fitness.js';
import { NON_APPLICATION_SCHEMAS, unclassifiedViolations } from './table-class-unclassified.js';
import { RLS_POLICY_ALLOWLIST } from './rls-policy-allowlist.js';
import type { RlsPolicyAllowlist } from './rls-fitness.js';
import {
  GRT_CHILD_DECLARATIONS_SQL,
  GRT_GUARD_TRIGGERS_SQL,
  guardTriggerViolations,
  type GrtGuardTriggerRow,
  type GrtChildDeclarationRow,
  GRT_DECLARATIONS_SQL,
  type GrtDeclarationRow,
  grtViolations,
  isGrtDefinerPolicy,
} from './grt-class-fitness.js';
import {
  organisationScopedViolations,
  reviewedOrganisationScoped,
  unmatchedOrganisationScoped,
} from './organisation-scoped-fitness.js';
import { tndViolations } from './tnd-class-fitness.js';
import { mbrViolations } from './mbr-class-fitness.js';

/**
 * Fitness rules for the table classes of ADR-0005 Amendments 2 and 4 and leader rulings R9 and
 * section 2. They complement `findRlsViolations` (which owns "RLS on, forced, tenant-scoped"):
 *
 * - **No OR** in any policy expression, on any table: an OR is how a "just this once" exemption
 *   sneaks in, and a second PERMISSIVE policy is an OR too.
 * - **Restrictive policies are `TO pm_app` explicitly.** A RESTRICTIVE policy with no role list
 *   applies to PUBLIC, which reads as protection for every role but is easy to widen by accident.
 * - **Registered tables** (`TABLE_CLASSES`) of class WSH, GRT, PRV and CON carry exactly one
 *   PERMISSIVE policy, `tenant_project_scope TO pm_app`, whose USING and WITH CHECK are exactly
 *   `tenant_id = app.tenant_id AND project_id = app.project_id`. Anything else permissive is refused
 *   unless it is on the reviewed policy allowlist (a dedicated job role, with its own mutation tests).
 * - **Organisation-scoped PRV tables** (`ORGANISATION_SCOPED_TABLES`) have no `project_id`. Their
 *   permissive policy is `tenant_isolation`, exactly `tenant_id = app.tenant_id`, and their
 *   `prv_owner_org` policy is FOR ALL and exactly `owner_org_id = app.party_org_id`.
 * - **Registered tables exist**, with the columns their class needs: WSH, GRT, PRV and CON have
 *   `tenant_id` and `project_id`; PRV adds `owner_org_id`; CON adds `contract_id NOT NULL` (R9).
 *
 * - **GRT tables are declared and their class policy is real** (`grt_record_grant`, ruling section 2):
 *   a registered GRT table has the deferred `grt_originator_required` trigger that
 *   `grt_declare_table` installs (it registers the record type and fails a commit without an
 *   originator grant) and the `grt_definer_scope` SELECT policy TO pm_grant_definer. Its restrictive
 *   USING must read `record_party_grant` for this table's record type, the caller's
 *   `app.party_org_id`, the tenant and the project; a predicate such as `true` is refused. A table
 *   that carries the trigger but is not registered as GRT is refused too.
 *
 * - **MBR tables** are readable and changeable by members only (`mbr-class-fitness.ts`): the
 *   restrictive `mbr_membership*` policies cover every command and each one asks about the person.
 *
 * Each table has one class by construction: the registry is a map keyed by table name.
 */
export type TableClassRule =
  | 'policy-uses-or'
  | 'restrictive-policy-role'
  | 'class-registry-table-missing'
  | 'class-column-missing'
  | 'class-scope-policy-missing'
  | 'class-scope-policy-invalid'
  | 'class-extra-permissive-policy'
  | 'class-restrictive-policy-missing'
  | 'class-restrictive-policy-trivial'
  | 'organisation-scoped-invalid'
  | 'grt-table-not-declared'
  | 'grt-write-policy-missing'
  | 'grt-declaration-unregistered'
  | 'grt-guard-trigger-invalid'
  | 'table-unclassified'
  | 'pending-entry-stale'
  | ConClassRule;

export interface TableClassViolation {
  readonly table: string;
  readonly rule: TableClassRule;
  readonly detail: string;
}

const RUNTIME_ROLE = 'pm_app';
const SCOPE_POLICY = 'tenant_project_scope';

const CANONICAL_PROJECT_PREDICATE =
  "((tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid) AND " +
  "(project_id = (NULLIF(current_setting('app.project_id'::text, true), ''::text))::uuid))";

const CANONICAL_TENANT_PREDICATE =
  "(tenant_id = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)";

/** The permissive policy a registered table must carry, and what it must say. */
interface ScopeContract {
  readonly name: string;
  readonly predicate: string;
  readonly meaning: string;
}

const PROJECT_SCOPE: ScopeContract = {
  name: SCOPE_POLICY,
  predicate: CANONICAL_PROJECT_PREDICATE,
  meaning: 'tenant_id = app.tenant_id AND project_id = app.project_id',
};
const ORGANISATION_SCOPE: ScopeContract = {
  name: 'tenant_isolation',
  predicate: CANONICAL_TENANT_PREDICATE,
  meaning: 'tenant_id = app.tenant_id',
};

interface PolicyRow {
  qualified_name: string;
  policyname: string;
  roles: string[];
  permissive: string;
  cmd: string;
  qual: string | null;
  with_check: string | null;
}

interface ColumnRow {
  qualified_name: string;
  column_name: string;
  is_nullable: string;
}

/** True when `expression` contains the keyword OR outside a string literal. */
export function containsOr(expression: string): boolean {
  const withoutLiterals = expression.replace(/'(?:[^']|'')*'/g, "''");
  return /\bOR\b/i.test(withoutLiterals);
}

function onlyRuntimeRole(policy: PolicyRow): boolean {
  return policy.roles.length === 1 && policy.roles[0] === RUNTIME_ROLE;
}

function matchesAllowance(policy: PolicyRow, allowlist: RlsPolicyAllowlist): boolean {
  const allowance = allowlist[`${policy.qualified_name}.${policy.policyname}`];
  if (allowance === undefined) {
    return false;
  }
  const live = [...policy.roles].sort();
  const reviewed = [...allowance.roles].sort();
  return (
    policy.cmd === allowance.command &&
    live.length === reviewed.length &&
    live.every((role, index) => role === reviewed[index])
  );
}

function scopePolicyViolations(policy: PolicyRow, scope: ScopeContract): TableClassViolation[] {
  const found: TableClassViolation[] = [];
  if (policy.permissive !== 'PERMISSIVE' || !onlyRuntimeRole(policy) || policy.cmd !== 'ALL') {
    found.push({
      table: policy.qualified_name,
      rule: 'class-scope-policy-invalid',
      detail: `"${scope.name}" must be PERMISSIVE, FOR ALL and TO ${RUNTIME_ROLE} only`,
    });
  }
  for (const [clause, expression] of [
    ['USING', policy.qual],
    ['WITH CHECK', policy.with_check],
  ] as const) {
    if (expression?.trim() !== scope.predicate) {
      found.push({
        table: policy.qualified_name,
        rule: 'class-scope-policy-invalid',
        detail: `"${scope.name}" ${clause} is not exactly ${scope.meaning}`,
      });
    }
  }
  return found;
}

function columnViolations(
  table: string,
  tableClass: TableClass,
  columns: readonly ColumnRow[],
): TableClassViolation[] {
  if (!PROJECT_SCOPED_CLASSES.has(tableClass)) {
    return [];
  }
  const needed = ['tenant_id', 'project_id'];
  if (tableClass === 'PRV') {
    needed.push('owner_org_id');
  }
  if (tableClass === 'CON') {
    needed.push('contract_id');
  }
  const found: TableClassViolation[] = [];
  for (const name of needed) {
    const column = columns.find((candidate) => candidate.column_name === name);
    if (column === undefined) {
      found.push({
        table,
        rule: 'class-column-missing',
        detail: `class ${tableClass} needs column ${name}`,
      });
    } else if (name === 'contract_id' && column.is_nullable !== 'NO') {
      found.push({
        table,
        rule: 'class-column-missing',
        detail: 'class CON needs contract_id NOT NULL (a nullable contract id is a CON leak, R9)',
      });
    }
  }
  return found;
}

/**
 * @param options.tableClasses "schema.table" -> class; defaults to the reviewed registry.
 * @param options.schemas Restrict the policy scan (used by the self-tests).
 * @param options.policyAllowlist Reviewed policies that are not the scope policy (job roles).
 * @param options.checkUnclassified Every application table must be registered, global, or pending.
 * @param options.unclassifiedPending Tables awaiting classification; entries need a reason.
 */
export async function findTableClassViolations(
  pool: pg.Pool,
  options: {
    tableClasses?: Readonly<Record<string, TableClass>>;
    schemas?: readonly string[];
    policyAllowlist?: RlsPolicyAllowlist;
    /** Require every application table to be classified or on the pending list. Default true. */
    checkUnclassified?: boolean;
    /** "schema.table" -> reason for tables not yet classified; defaults to the reviewed list. */
    unclassifiedPending?: Readonly<Record<string, string>>;
    /** Global tables, exempt from classification; defaults to the two reviewed global lists. */
    globalTables?: Readonly<Record<string, string>>;
    /** PRV tables with no project line; defaults to the reviewed list. */
    organisationScoped?: Readonly<Record<string, string>>;
  } = {},
): Promise<TableClassViolation[]> {
  const tableClasses = options.tableClasses ?? REVIEWED_TABLE_CLASSES;
  const policyAllowlist = options.policyAllowlist ?? RLS_POLICY_ALLOWLIST;
  const organisationScoped = options.organisationScoped ?? reviewedOrganisationScoped(options);
  const schemaFilter = options.schemas ?? null;

  const policies = await pool.query<PolicyRow>(
    `select schemaname || '.' || tablename as qualified_name, policyname, roles::text[] as roles,
            permissive, cmd, qual, with_check
       from pg_policies
      where schemaname <> all ($1::text[])
        and ($2::text[] is null or schemaname = any ($2::text[]))
      order by 1, 2`,
    [NON_APPLICATION_SCHEMAS, schemaFilter],
  );
  const registered = Object.keys(tableClasses);
  const columns = await pool.query<ColumnRow>(
    `select table_schema || '.' || table_name as qualified_name, column_name, is_nullable
       from information_schema.columns
      where table_schema || '.' || table_name = any ($1::text[])`,
    [registered],
  );
  const existing = await pool.query<{ qualified_name: string }>(
    `select n.nspname || '.' || c.relname as qualified_name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and n.nspname || '.' || c.relname = any ($1::text[])`,
    [registered],
  );
  const existingTables = new Set(existing.rows.map((row) => row.qualified_name));
  const declarations = await pool.query<GrtDeclarationRow>(GRT_DECLARATIONS_SQL, [schemaFilter]);
  const declared = new Map(declarations.rows.map((row) => [row.qualified_name, row]));

  const children = await pool.query<GrtChildDeclarationRow>(GRT_CHILD_DECLARATIONS_SQL, [
    schemaFilter,
  ]);
  const parts = new Map(children.rows.map((row) => [row.qualified_name, row]));

  const guards = await pool.query<GrtGuardTriggerRow>(GRT_GUARD_TRIGGERS_SQL, [schemaFilter]);

  const violations: TableClassViolation[] = guardTriggerViolations(
    [...declared.keys(), ...parts.keys()].filter((table) => table in tableClasses),
    guards.rows.filter((row) => row.qualified_name in tableClasses),
  );
  for (const policy of policies.rows) {
    for (const expression of [policy.qual, policy.with_check]) {
      if (expression !== null && containsOr(expression)) {
        violations.push({
          table: policy.qualified_name,
          rule: 'policy-uses-or',
          detail: `policy "${policy.policyname}" contains OR; policies never use OR (R9)`,
        });
        break;
      }
    }
    if (policy.permissive === 'RESTRICTIVE' && !onlyRuntimeRole(policy)) {
      violations.push({
        table: policy.qualified_name,
        rule: 'restrictive-policy-role',
        detail: `RESTRICTIVE policy "${policy.policyname}" must be explicitly TO ${RUNTIME_ROLE} (roles: ${policy.roles.join(', ')})`,
      });
    }
  }

  for (const row of [...declarations.rows, ...children.rows]) {
    if (tableClasses[row.qualified_name] !== 'GRT') {
      violations.push({
        table: row.qualified_name,
        rule: 'grt-declaration-unregistered',
        detail: 'carries a GRT declaration trigger but is not registered as class GRT',
      });
    }
  }

  for (const [table, tableClass] of Object.entries(tableClasses)) {
    if (!existingTables.has(table)) {
      violations.push({
        table,
        rule: 'class-registry-table-missing',
        detail: `registered as ${tableClass} but not in the database`,
      });
      continue;
    }
    if (!PROJECT_SCOPED_CLASSES.has(tableClass)) {
      continue;
    }
    const tableColumns = columns.rows.filter((column) => column.qualified_name === table);
    const onTable = policies.rows.filter((policy) => policy.qualified_name === table);
    const organisationOnly = Object.hasOwn(organisationScoped, table);
    violations.push(
      ...(organisationOnly
        ? organisationScopedViolations(table, tableColumns, onTable, RUNTIME_ROLE)
        : columnViolations(table, tableClass, tableColumns)),
    );
    const contract = organisationOnly ? ORGANISATION_SCOPE : PROJECT_SCOPE;
    const scope = onTable.filter((policy) => policy.policyname === contract.name);
    if (scope.length === 0) {
      violations.push({
        table,
        rule: 'class-scope-policy-missing',
        detail: `class ${tableClass} needs a PERMISSIVE ${contract.name} policy TO ${RUNTIME_ROLE}`,
      });
    }
    const restrictiveName = CLASS_RESTRICTIVE_POLICY[tableClass];
    if (
      restrictiveName !== undefined &&
      !onTable.some(
        (policy) => policy.policyname === restrictiveName && policy.permissive === 'RESTRICTIVE',
      )
    ) {
      violations.push({
        table,
        rule: 'class-restrictive-policy-missing',
        detail: `class ${tableClass} needs a RESTRICTIVE policy named ${restrictiveName} TO ${RUNTIME_ROLE}`,
      });
    }
    if (tableClass === 'TND') {
      violations.push(...tndViolations(table, onTable));
    }
    if (tableClass === 'MBR') {
      violations.push(...mbrViolations(table, onTable));
    }
    if (tableClass === 'GRT') {
      violations.push(...grtViolations(table, onTable, declared.get(table), parts.get(table)));
    }
    for (const policy of onTable) {
      if (policy.policyname === contract.name) {
        violations.push(...scopePolicyViolations(policy, contract));
      } else if (tableClass === 'GRT' && isGrtDefinerPolicy(policy)) {
        // Checked by grtViolations: the one reviewed permissive policy next to the scope policy.
      } else if (policy.permissive === 'PERMISSIVE' && !matchesAllowance(policy, policyAllowlist)) {
        violations.push({
          table,
          rule: 'class-extra-permissive-policy',
          detail: `"${policy.policyname}" is PERMISSIVE next to ${contract.name}: it would OR with it. Make it RESTRICTIVE or review it onto the policy allowlist`,
        });
      }
    }
  }
  violations.push(...unmatchedOrganisationScoped(organisationScoped, tableClasses));
  if (options.checkUnclassified ?? true) {
    violations.push(
      ...(await unclassifiedViolations(pool, {
        schemaFilter,
        registered: new Set(registered),
        pending: options.unclassifiedPending ?? UNCLASSIFIED_PENDING,
        globalTables: options.globalTables ?? { ...RLS_ALLOWLIST, ...GLOBAL_ROLE_BOUND_TABLES },
      })),
    );
  }
  violations.push(...(await findConClassViolations(pool, tableClasses)));
  return violations;
}
