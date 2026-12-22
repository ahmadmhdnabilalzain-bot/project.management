import type pg from 'pg';
import { RLS_POLICY_ALLOWLIST } from './rls-policy-allowlist.js';
import { PROJECT_SCOPED_CLASSES, REVIEWED_TABLE_CLASSES } from './reviewed-table-classes.js';

/**
 * Schemas that are never application data: PostgreSQL's own, and drizzle's
 * migration bookkeeping, which only the schema owner touches.
 */
const NON_APPLICATION_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'drizzle'];

/** A table that is deliberately exempt from tenant RLS, with the reason a reviewer accepted. */
export type RlsAllowlist = Readonly<Record<string, string>>;

/**
 * Tables that are deliberately exempt from tenant RLS: "schema.table" -> why a
 * reviewer accepted it. Adding an entry is a security decision.
 */
export const RLS_ALLOWLIST: RlsAllowlist = {
  'public.installation':
    'Global single-row setting of the installation (L-059): holds no tenant data. No runtime role has a grant; only the installation_* SECURITY DEFINER functions reach it.',
  'public.identity_tenant':
    "Global login index (ADR-0005 Amendment 1): sign-in must find an identity's tenants before any tenant is known. Owned by the migrator with no grants to the runtime role; only the SECURITY DEFINER functions register_identity_tenant, unregister_identity_tenant and tenants_for_identity reach it.",
  'public.session_key':
    'Wrapped data keys of the browser-session module (ADR-0011 D2): no tenant_id and no tenant data, because a session belongs to an identity and spans tenants. Each row is a data key wrapped by the session key provider, useless without its key-encryption key. Grants: INSERT, SELECT and UPDATE (retired_at) for pm_app only.',
};

/**
 * The only grants a table of `RLS_ALLOWLIST` may carry (a table not listed here carries none), as
 * the catalogue records them: "role:PRIVILEGE" or "role:PRIVILEGE(column)". Anything else on the
 * table, or one of these missing from its grants and added as a wider one, is a violation.
 */
export const RLS_ALLOWLIST_GRANTS: Readonly<Record<string, readonly string[]>> = {
  'public.installation': [
    'pm_installation_definer:SELECT',
    'pm_installation_definer:UPDATE(singleton)',
  ],
  'public.session_key': ['pm_app:INSERT', 'pm_app:SELECT', 'pm_app:UPDATE(retired_at)'],
};

/**
 * Global tables that do carry row-level security, bound to a role instead of a tenant, so they
 * take no table class. Their policies are reviewed one by one in `RLS_POLICY_ALLOWLIST`.
 */
export const GLOBAL_ROLE_BOUND_TABLES: RlsAllowlist = {
  'public.identity':
    'Verified (issuer, subject) pairs (ADR-0005 Amendment 1): no tenant exists at sign-in. Only pm_identity has a policy and a grant; pm_app reaches it through identity_for_subject.',
};

/**
 * Tables whose owning-tenant column is not `tenant_id`: "schema.table" -> column.
 * The tenants table is keyed by its own `id`.
 */
export const RLS_TENANT_COLUMNS: Readonly<Record<string, string>> = { 'public.tenants': 'id' };

/** The reviewed exemptions, tenant columns and role-bound policy exemptions of the real schema: pass to `findRlsViolations` for every check of the migrated database. */
export const REVIEWED_RLS_OPTIONS = {
  allowlist: RLS_ALLOWLIST,
  tenantColumns: RLS_TENANT_COLUMNS,
  policyAllowlist: RLS_POLICY_ALLOWLIST,
  tableClasses: REVIEWED_TABLE_CLASSES,
} as const;

/**
 * A policy that is deliberately not tenant-scoped, bound to the exact roles and command
 * it was reviewed for. If the live policy's roles or command differ in any way (for
 * example `TO pm_app` instead of `TO pm_relay`), the exemption does not apply and the
 * policy is checked like any other.
 */
export interface RlsPolicyAllowance {
  readonly roles: readonly string[];
  /** `pg_policies.cmd`: SELECT, INSERT, UPDATE, DELETE or ALL. */
  readonly command: string;
  readonly reason: string;
}
/** "schema.table.policy" -> allowance. */
export type RlsPolicyAllowlist = Readonly<Record<string, RlsPolicyAllowance>>;

export interface RlsViolation {
  readonly table: string;
  readonly rule:
    'rls-not-enabled' | 'rls-not-forced' | 'rls-no-policy' | 'policy-not-tenant-scoped';
  readonly detail: string;
}

interface TableRow {
  qualified_name: string;
  rls_enabled: boolean;
  rls_forced: boolean;
}

interface PolicyRow {
  qualified_name: string;
  policyname: string;
  roles: string[];
  cmd: string;
  qual: string | null;
  with_check: string | null;
}

/** Column holding the owning tenant, unless a table is listed in `tenantColumns`. */
const DEFAULT_TENANT_COLUMN = 'tenant_id';

/**
 * The only accepted policy predicate, exactly as PostgreSQL renders it from
 * `<column> = nullif(current_setting('app.tenant_id', true), '')::uuid`. A
 * substring check would accept `true or current_setting('app.tenant_id', true) is null`;
 * matching the whole expression rejects OR, NOT, extra predicates and any other shape,
 * so a new kind of policy has to be reviewed and added here on purpose.
 */
function isCanonicalTenantPredicate(expression: string, column: string): boolean {
  const canonical = `(${column} = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)`;
  return expression.trim() === canonical;
}

/**
 * The project-scoped predicate of the WSH class (ADR-0005 Amendment 2): the canonical tenant
 * predicate AND the same shape on `app.project_id`, exactly as PostgreSQL renders it. Like the
 * tenant predicate it is matched as a whole, so an OR or any extra term is rejected.
 */
function isCanonicalTenantProjectPredicate(expression: string, column: string): boolean {
  const tenant = `(${column} = (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid)`;
  const project = `(project_id = (NULLIF(current_setting('app.project_id'::text, true), ''::text))::uuid)`;
  return expression.trim() === `(${tenant} AND ${project})`;
}

/** True only when the live policy's roles (as a set) and command equal the reviewed entry exactly. */
function matchesAllowance(policy: PolicyRow, allowance: RlsPolicyAllowance): boolean {
  const live = [...policy.roles].sort();
  const reviewed = [...allowance.roles].sort();
  return (
    policy.cmd === allowance.command &&
    live.length === reviewed.length &&
    live.every((role, index) => role === reviewed[index])
  );
}

/**
 * Fitness function for tenant isolation (threat model T-13, ST-01). Inspects the
 * live catalogue, so a table or policy added by a future migration is checked
 * without anyone remembering to update this test:
 *
 * - every application table has row-level security enabled AND forced, whether or
 *   not it has a `tenant_id` column, unless it is on the reviewed allowlist;
 * - every table with forced RLS has at least one policy: with none it is deny-all, which is
 *   safe but almost always a mistake that surfaces later as a storm of 404s (a table that really
 *   is deny-all needs an allowlist entry with a reason);
 * - every policy's USING and WITH CHECK expression is exactly the canonical tenant
 *   predicate on the table's tenant column (`tenant_id`, or the column named in `tenantColumns`).
 *
 * Throws, rather than passing vacuously, when an unrestricted scan finds no application tables.
 *
 * @param schemas Restrict the scan (used by the self-tests); defaults to every application schema.
 * @param allowlist `"schema.table"` -> reason. An entry without a reason is rejected.
 * @param tenantColumns `"schema.table"` -> column, for a table keyed differently (the tenants table uses `id`).
 * @param policyAllowlist `"schema.table.policy"` -> exact roles, command and reason, for a policy
 *   that is not tenant-scoped because it serves a dedicated cross-tenant role (ADR-0013 D2).
 */
export async function findRlsViolations(
  pool: pg.Pool,
  options: {
    schemas?: readonly string[];
    allowlist?: RlsAllowlist;
    tenantColumns?: Readonly<Record<string, string>>;
    policyAllowlist?: RlsPolicyAllowlist;
    /**
     * "schema.table" -> class. A table of a project-scoped class (WSH, GRT, PRV, CON) is checked
     * by `findTableClassViolations` (tenant AND project scope policy), so its policies are not
     * held to the tenant-only predicate here. RLS enabled and forced still apply to it.
     */
    tableClasses?: Readonly<Record<string, string>>;
  } = {},
): Promise<RlsViolation[]> {
  const allowlist = options.allowlist ?? {};
  for (const [table, reason] of Object.entries(allowlist)) {
    if (reason.trim() === '') {
      throw new Error(`RLS allowlist entry "${table}" needs a reason.`);
    }
  }
  const policyAllowlist = options.policyAllowlist ?? {};
  for (const [policy, { reason }] of Object.entries(policyAllowlist)) {
    if (reason.trim() === '') {
      throw new Error(`RLS policy allowlist entry "${policy}" needs a reason.`);
    }
  }
  const schemaFilter = options.schemas ?? null;

  const tables = await pool.query<TableRow>(
    `select n.nspname || '.' || c.relname as qualified_name,
            c.relrowsecurity as rls_enabled,
            c.relforcerowsecurity as rls_forced
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p')
        and n.nspname <> all ($1::text[])
        and n.nspname not like 'pg\\_%'
        and ($2::text[] is null or n.nspname = any ($2::text[]))
      order by 1`,
    [NON_APPLICATION_SCHEMAS, schemaFilter],
  );
  const policies = await pool.query<PolicyRow>(
    `select schemaname || '.' || tablename as qualified_name, policyname, roles::text[] as roles, cmd, qual, with_check
       from pg_policies
      where schemaname <> all ($1::text[])
        and ($2::text[] is null or schemaname = any ($2::text[]))
      order by 1, 2`,
    [NON_APPLICATION_SCHEMAS, schemaFilter],
  );

  if (options.schemas === undefined && tables.rows.length === 0) {
    throw new Error(
      'RLS fitness check found no application tables: the catalogue query is wrong or the migrations did not run.',
    );
  }

  const tablesWithPolicy = new Set(policies.rows.map((policy) => policy.qualified_name));
  const tenantColumns = options.tenantColumns ?? {};
  const classes = options.tableClasses ?? {};
  const violations: RlsViolation[] = [];
  for (const table of tables.rows) {
    if (table.qualified_name in allowlist) {
      continue;
    }
    if (!table.rls_enabled) {
      violations.push({
        table: table.qualified_name,
        rule: 'rls-not-enabled',
        detail: 'ENABLE ROW LEVEL SECURITY is missing',
      });
    } else if (!table.rls_forced) {
      violations.push({
        table: table.qualified_name,
        rule: 'rls-not-forced',
        detail: 'FORCE ROW LEVEL SECURITY is missing',
      });
    } else if (!tablesWithPolicy.has(table.qualified_name)) {
      violations.push({
        table: table.qualified_name,
        rule: 'rls-no-policy',
        detail: 'RLS is forced but the table has no policy, so it denies every row',
      });
    }
  }
  for (const policy of policies.rows) {
    if (policy.qualified_name in allowlist) {
      continue;
    }
    const allowance = policyAllowlist[`${policy.qualified_name}.${policy.policyname}`];
    if (allowance !== undefined && matchesAllowance(policy, allowance)) {
      continue;
    }
    if (PROJECT_SCOPED_CLASSES.has(classes[policy.qualified_name] ?? '')) {
      continue;
    }
    for (const [clause, expression] of [
      ['USING', policy.qual],
      ['WITH CHECK', policy.with_check],
    ] as const) {
      const column = tenantColumns[policy.qualified_name] ?? DEFAULT_TENANT_COLUMN;
      if (
        expression !== null &&
        !isCanonicalTenantPredicate(expression, column) &&
        !isCanonicalTenantProjectPredicate(expression, column)
      ) {
        violations.push({
          table: policy.qualified_name,
          rule: 'policy-not-tenant-scoped',
          detail: `policy "${policy.policyname}" ${clause} is not exactly ${column} = nullif(current_setting('app.tenant_id', true), '')::uuid (optionally AND project_id = nullif(current_setting('app.project_id', true), '')::uuid)`,
        });
      }
    }
  }
  return violations;
}
