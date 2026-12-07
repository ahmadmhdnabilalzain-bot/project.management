import type pg from 'pg';

/**
 * Schemas that are never application data: PostgreSQL's own, and drizzle's
 * migration bookkeeping, which only the schema owner touches.
 */
const NON_APPLICATION_SCHEMAS = ['pg_catalog', 'information_schema', 'pg_toast', 'drizzle'];

/** A table that is deliberately exempt from tenant RLS, with the reason a reviewer accepted. */
export type RlsAllowlist = Readonly<Record<string, string>>;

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
 */
export async function findRlsViolations(
  pool: pg.Pool,
  options: {
    schemas?: readonly string[];
    allowlist?: RlsAllowlist;
    tenantColumns?: Readonly<Record<string, string>>;
  } = {},
): Promise<RlsViolation[]> {
  const allowlist = options.allowlist ?? {};
  for (const [table, reason] of Object.entries(allowlist)) {
    if (reason.trim() === '') {
      throw new Error(`RLS allowlist entry "${table}" needs a reason.`);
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
    `select schemaname || '.' || tablename as qualified_name, policyname, qual, with_check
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
    for (const [clause, expression] of [
      ['USING', policy.qual],
      ['WITH CHECK', policy.with_check],
    ] as const) {
      const column = tenantColumns[policy.qualified_name] ?? DEFAULT_TENANT_COLUMN;
      if (expression !== null && !isCanonicalTenantPredicate(expression, column)) {
        violations.push({
          table: policy.qualified_name,
          rule: 'policy-not-tenant-scoped',
          detail: `policy "${policy.policyname}" ${clause} is not exactly ${column} = nullif(current_setting('app.tenant_id', true), '')::uuid`,
        });
      }
    }
  }
  return violations;
}
