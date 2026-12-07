import type pg from 'pg';

/**
 * Schemas that are never application data: PostgreSQL's own, and drizzle's
 * migration bookkeeping, which only the schema owner touches.
 */
const NON_APPLICATION_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'drizzle'];

/** A table that is deliberately exempt from tenant RLS, with the reason a reviewer accepted. */
export type RlsAllowlist = Readonly<Record<string, string>>;

/**
 * A role-targeted policy that is deliberately not tenant-scoped: "schema.table.policy" -> why
 * a reviewer accepted it. Narrower than a table exemption: the table's tenant policies are still
 * checked, and the policy must apply to named non-public roles only (see `findRlsViolations`).
 */
export type RlsPolicyAllowlist = Readonly<Record<string, string>>;

export interface RlsViolation {
  readonly table: string;
  readonly rule: 'rls-not-enabled' | 'rls-not-forced' | 'policy-ignores-tenant';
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
  qual: string | null;
  with_check: string | null;
}

/** Every policy expression must be scoped by the tenant GUC; `true` or an unrelated predicate is a leak. */
const TENANT_SETTING = 'app.tenant_id';

/**
 * Fitness function for tenant isolation (threat model T-13, ST-01). Inspects the
 * live catalogue, so a table or policy added by a future migration is checked
 * without anyone remembering to update this test:
 *
 * - every application table has row-level security enabled AND forced, whether or
 *   not it has a `tenant_id` column, unless it is on the reviewed allowlist;
 * - every policy's USING and WITH CHECK expression references `app.tenant_id`.
 *
 * @param schemas Restrict the scan (used by the self-tests); defaults to every application schema.
 * @param allowlist `"schema.table"` -> reason. An entry without a reason is rejected.
 * @param policyAllowlist `"schema.table.policy"` -> reason, for a policy that is not tenant-scoped
 *   because it serves a dedicated cross-tenant role (ADR-0013 D2). The policy must name its roles
 *   (never `public`), so it cannot widen what the runtime role sees. A reason is required.
 */
export async function findRlsViolations(
  pool: pg.Pool,
  options: {
    schemas?: readonly string[];
    allowlist?: RlsAllowlist;
    policyAllowlist?: RlsPolicyAllowlist;
  } = {},
): Promise<RlsViolation[]> {
  const allowlist = options.allowlist ?? {};
  for (const [table, reason] of Object.entries(allowlist)) {
    if (reason.trim() === '') {
      throw new Error(`RLS allowlist entry "${table}" needs a reason.`);
    }
  }
  const policyAllowlist = options.policyAllowlist ?? {};
  for (const [policy, reason] of Object.entries(policyAllowlist)) {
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
    `select schemaname || '.' || tablename as qualified_name, policyname, roles::text[] as roles, qual, with_check
       from pg_policies
      where schemaname <> all ($1::text[])
        and ($2::text[] is null or schemaname = any ($2::text[]))
      order by 1, 2`,
    [NON_APPLICATION_SCHEMAS, schemaFilter],
  );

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
    }
  }
  for (const policy of policies.rows) {
    if (policy.qualified_name in allowlist) {
      continue;
    }
    const allowedPolicy = `${policy.qualified_name}.${policy.policyname}` in policyAllowlist;
    if (allowedPolicy && !policy.roles.includes('public')) {
      continue;
    }
    for (const [clause, expression] of [
      ['USING', policy.qual],
      ['WITH CHECK', policy.with_check],
    ] as const) {
      if (expression !== null && !expression.includes(TENANT_SETTING)) {
        violations.push({
          table: policy.qualified_name,
          rule: 'policy-ignores-tenant',
          detail: `policy "${policy.policyname}" ${clause} does not reference app.tenant_id`,
        });
      }
    }
  }
  return violations;
}
