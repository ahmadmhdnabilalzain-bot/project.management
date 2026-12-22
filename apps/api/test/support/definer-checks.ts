import type pg from 'pg';

/**
 * Rules every SECURITY DEFINER function must keep (ADR-0005 Amendment 1, ADR-0011 R10):
 * it is `SECURITY DEFINER`, it pins `search_path = pg_catalog, pg_temp`, `PUBLIC` cannot
 * execute it, and it is owned by `expectedOwner`. Returns the broken rules by name, so a
 * test can assert `[]` on the real database and the exact rule on a deliberately broken one.
 */
export type DefinerViolation =
  'not-security-definer' | 'search-path-not-pinned' | 'public-can-execute' | 'wrong-owner';

export async function definerViolations(
  pool: pg.Pool | pg.PoolClient,
  signature: string,
  expectedOwner: string,
): Promise<DefinerViolation[]> {
  const { rows } = await pool.query<{
    prosecdef: boolean;
    proconfig: string[] | null;
    owner: string;
    public_execute: boolean;
  }>(
    `select p.prosecdef,
            p.proconfig,
            pg_get_userbyid(p.proowner) as owner,
            exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                     where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute
       from pg_proc p
      where p.oid = $1::regprocedure`,
    [signature],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`No such function: ${signature}`);
  }
  const violations: DefinerViolation[] = [];
  if (!row.prosecdef) violations.push('not-security-definer');
  if (!(row.proconfig ?? []).includes('search_path=pg_catalog, pg_temp'))
    violations.push('search-path-not-pinned');
  if (row.public_execute) violations.push('public-can-execute');
  if (row.owner !== expectedOwner) violations.push('wrong-owner');
  return violations;
}
