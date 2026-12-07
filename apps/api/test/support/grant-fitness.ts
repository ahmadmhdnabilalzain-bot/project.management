import type pg from 'pg';

/**
 * Fitness rules for the SECURITY DEFINER functions and the dedicated role of the record-grant
 * slice (leader ruling section 3, ADR-0005 Amendment 1 "Test obligations", threat T-13). Every
 * definer function is on a reviewed registry, so an unlisted one fails the build, and each listed
 * one must keep the properties that make a definer safe:
 *
 * - it is SECURITY DEFINER with `search_path` pinned to `pg_catalog, pg_temp`;
 * - it is owned by the dedicated role, and `EXECUTE` is not granted to PUBLIC;
 * - exactly the reviewed roles may execute it (`pm_app`, and nobody else);
 * - it takes no tenant argument: the tenant comes from the transaction's settings;
 * - it returns only what the registry says (a boolean, never rows or ids of other parties).
 *
 * The role itself must be NOLOGIN and NOBYPASSRLS, own no table, and hold exactly the table
 * privileges reviewed for it, so row-level security and every WITH CHECK bind it.
 */
export interface DefinerFunctionEntry {
  /** `schema.name(argument types)`, as `to_regprocedure` reads it. */
  readonly signature: string;
  readonly owner: string;
  /** Roles that may execute it, besides the owner. */
  readonly executableBy: readonly string[];
  /** The result type, as `format_type` prints it. */
  readonly returns: string;
  readonly reason: string;
}

export type DefinerRegistry = readonly DefinerFunctionEntry[];

export type GrantFitnessRule =
  | 'definer-function-missing'
  | 'definer-not-security-definer'
  | 'definer-search-path-not-pinned'
  | 'definer-owner-wrong'
  | 'definer-execute-public'
  | 'definer-execute-roles-wrong'
  | 'definer-tenant-argument'
  | 'definer-returns-wrong-type'
  | 'definer-unregistered'
  | 'definer-role-unsafe'
  | 'definer-role-owns-table'
  | 'definer-role-privileges-wrong';

export interface GrantFitnessViolation {
  readonly subject: string;
  readonly rule: GrantFitnessRule;
  readonly detail: string;
}

/** The reviewed registry of the record-grant slice. Adding an entry is a security decision. */
export const GRANT_DEFINER_REGISTRY: DefinerRegistry = [
  {
    signature: 'pm_grants.grant_record_access(text, uuid, uuid, text)',
    owner: 'pm_grant_definer',
    executableBy: ['pm_app'],
    returns: 'boolean',
    reason:
      'Writes record_party_grant as pm_grant_definer after checking scope, record, caller authority and grantee participation (ADR-0005 Amendment 2 section 4).',
  },
  {
    signature: 'pm_grants.revoke_record_access(text, uuid, uuid)',
    owner: 'pm_grant_definer',
    executableBy: ['pm_app'],
    returns: 'boolean',
    reason:
      'Deletes from record_party_grant as pm_grant_definer after checking scope and caller authority, and keeps at least one originator.',
  },
];

/**
 * The table privileges `pm_grant_definer` holds, and nothing else: "table" -> privilege types,
 * column-level SELECT shown as `SELECT(column)`. A GRT table's `SELECT(id, tenant_id, project_id)`
 * is granted by `grt_declare_table`, so every declared GRT table adds one entry.
 */
export const GRANT_DEFINER_PRIVILEGES: Readonly<Record<string, readonly string[]>> = {
  'public.record_party_grant': ['DELETE', 'INSERT', 'SELECT'],
  'public.participants': [
    'SELECT(deleted_at)',
    'SELECT(organisation_id)',
    'SELECT(project_id)',
    'SELECT(status)',
    'SELECT(tenant_id)',
  ],
};

interface FunctionRow {
  prosecdef: boolean;
  proconfig: string[] | null;
  owner: string;
  arg_names: string[] | null;
  returns: string;
  public_execute: boolean;
  executors: string[];
}

const PINNED_SEARCH_PATH = 'search_path=pg_catalog, pg_temp';

export async function findDefinerFunctionViolations(
  pool: pg.Pool,
  options: {
    registry?: DefinerRegistry;
    /** Schemas scanned for definer functions missing from the registry. */
    schemas?: readonly string[];
    /** Roles whose EXECUTE is checked against `executableBy`. */
    runtimeRoles?: readonly string[];
  } = {},
): Promise<GrantFitnessViolation[]> {
  const registry = options.registry ?? GRANT_DEFINER_REGISTRY;
  const schemas = options.schemas ?? ['pm_grants'];
  const runtimeRoles = options.runtimeRoles ?? ['pm_app'];
  const violations: GrantFitnessViolation[] = [];

  for (const entry of registry) {
    const found = await pool.query<FunctionRow>(
      `select p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner,
              p.proargnames as arg_names, format_type(p.prorettype, null) as returns,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute,
              array(select r.rolname::text from pg_roles r
                     where r.rolname = any ($2::text[])
                       and has_function_privilege(r.oid, p.oid, 'EXECUTE')
                     order by 1) as executors
         from pg_proc p where p.oid = to_regprocedure($1)`,
      [entry.signature, runtimeRoles],
    );
    const row = found.rows[0];
    if (row === undefined) {
      violations.push({
        subject: entry.signature,
        rule: 'definer-function-missing',
        detail: 'is on the registry but does not exist',
      });
      continue;
    }
    const subject = entry.signature;
    if (!row.prosecdef) {
      violations.push({
        subject,
        rule: 'definer-not-security-definer',
        detail: 'must be SECURITY DEFINER',
      });
    }
    if (!(row.proconfig ?? []).includes(PINNED_SEARCH_PATH)) {
      violations.push({
        subject,
        rule: 'definer-search-path-not-pinned',
        detail: `must pin ${PINNED_SEARCH_PATH}`,
      });
    }
    if (row.owner !== entry.owner) {
      violations.push({
        subject,
        rule: 'definer-owner-wrong',
        detail: `is owned by ${row.owner}, expected ${entry.owner}`,
      });
    }
    if (row.public_execute) {
      violations.push({
        subject,
        rule: 'definer-execute-public',
        detail: 'EXECUTE is granted to PUBLIC',
      });
    }
    const expectedExecutors = [...entry.executableBy].sort();
    if (JSON.stringify(row.executors) !== JSON.stringify(expectedExecutors)) {
      violations.push({
        subject,
        rule: 'definer-execute-roles-wrong',
        detail: `runtime roles with EXECUTE are [${row.executors.join(', ')}], expected [${expectedExecutors.join(', ')}]`,
      });
    }
    if ((row.arg_names ?? []).some((name) => /tenant/i.test(name))) {
      violations.push({
        subject,
        rule: 'definer-tenant-argument',
        detail: 'takes a tenant argument; the tenant comes from app.tenant_id',
      });
    }
    if (row.returns !== entry.returns) {
      violations.push({
        subject,
        rule: 'definer-returns-wrong-type',
        detail: `returns ${row.returns}, expected ${entry.returns}`,
      });
    }
  }

  // Canonical `schema.name(types)` text of the registered functions, as PostgreSQL prints it.
  const registered = new Set<string>();
  for (const entry of registry) {
    const canonical = await pool.query<{ text: string | null }>(
      `select to_regprocedure($1)::text as text`,
      [entry.signature],
    );
    if (canonical.rows[0]?.text != null) {
      registered.add(canonical.rows[0].text);
    }
  }
  const live = await pool.query<{ signature: string }>(
    `select p.oid::regprocedure::text as signature
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname = any ($1::text[])
      order by 1`,
    [schemas],
  );
  for (const row of live.rows) {
    if (!registered.has(row.signature)) {
      violations.push({
        subject: row.signature,
        rule: 'definer-unregistered',
        detail: 'is SECURITY DEFINER but not on the reviewed registry',
      });
    }
  }
  return violations;
}

/**
 * The dedicated definer role: NOLOGIN, NOBYPASSRLS, not a superuser, owns no table, and holds exactly the
 * reviewed table privileges (plus a column-level SELECT on each declared GRT table).
 */
export async function findGrantRoleViolations(
  pool: pg.Pool,
  options: {
    role?: string;
    privileges?: Readonly<Record<string, readonly string[]>>;
  } = {},
): Promise<GrantFitnessViolation[]> {
  const role = options.role ?? 'pm_grant_definer';
  const expected = options.privileges ?? GRANT_DEFINER_PRIVILEGES;
  const violations: GrantFitnessViolation[] = [];
  const roleRow = await pool.query<{
    rolcanlogin: boolean;
    rolbypassrls: boolean;
    rolsuper: boolean;
  }>(`select rolcanlogin, rolbypassrls, rolsuper from pg_roles where rolname = $1`, [role]);
  const flags = roleRow.rows[0];
  if (flags === undefined) {
    return [{ subject: role, rule: 'definer-role-unsafe', detail: 'the role does not exist' }];
  }
  if (flags.rolcanlogin || flags.rolbypassrls || flags.rolsuper) {
    violations.push({
      subject: role,
      rule: 'definer-role-unsafe',
      detail: 'must be NOLOGIN, NOBYPASSRLS and not a superuser',
    });
  }
  const owned = await pool.query<{ qualified_name: string }>(
    `select n.nspname || '.' || c.relname as qualified_name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm') and pg_get_userbyid(c.relowner) = $1`,
    [role],
  );
  for (const row of owned.rows) {
    violations.push({
      subject: role,
      rule: 'definer-role-owns-table',
      detail: `owns ${row.qualified_name}: it must not, so that row-level security binds it`,
    });
  }
  const held = await pool.query<{ qualified_name: string; privilege: string }>(
    `with me as (select oid from pg_roles where rolname = $1)
     select n.nspname || '.' || c.relname as qualified_name, a.privilege_type as privilege
       from pg_class c join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(c.relacl) a
      where c.relkind in ('r', 'p') and a.grantee = (select oid from me)
     union all
     select n.nspname || '.' || c.relname, a.privilege_type || '(' || att.attname || ')'
       from pg_attribute att
       join pg_class c on c.oid = att.attrelid
       join pg_namespace n on n.oid = c.relnamespace,
            lateral aclexplode(att.attacl) a
      where att.attacl is not null and not att.attisdropped and a.grantee = (select oid from me)`,
    [role],
  );
  const actual = new Map<string, Set<string>>();
  for (const row of held.rows) {
    const set = actual.get(row.qualified_name) ?? new Set<string>();
    set.add(row.privilege);
    actual.set(row.qualified_name, set);
  }
  for (const [table, privileges] of actual) {
    // A declared GRT table: column-level SELECT on exactly id, tenant_id and project_id.
    const allowed = new Set(
      expected[table] ?? ['SELECT(id)', 'SELECT(project_id)', 'SELECT(tenant_id)'],
    );
    const extra = [...privileges].filter((privilege) => !allowed.has(privilege));
    const missing =
      expected[table] === undefined ? [] : [...allowed].filter((p) => !privileges.has(p));
    if (extra.length > 0 || missing.length > 0) {
      violations.push({
        subject: role,
        rule: 'definer-role-privileges-wrong',
        detail: `${table}: unexpected [${extra.join(', ')}], missing [${missing.join(', ')}]`,
      });
    }
  }
  return violations;
}
