import { APPLICATION_SCHEMA, type CatalogueContext } from './catalogue.js';
import { findHoldings, holdersOf, revokeAdvice } from './privileges.js';
import type { Holding, RelationKind } from './privileges.js';
import type { IsolationRule, IsolationViolation } from './types.js';

const ALL_TABLE_LIKE: readonly RelationKind[] = ['r', 'p', 'v', 'm', 'f'];
const DATA_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

const toViolations = (
  rule: IsolationRule,
  holdings: readonly Holding[],
  why: string,
): IsolationViolation[] =>
  holdings.map((holding) => ({
    object: holding.object,
    rule,
    detail: `${revokeAdvice(holding, holding.object)}${why}`,
  }));

/** TRUNCATE skips row-level security; REFERENCES and TRIGGER let a role probe or observe rows. */
export async function dangerousPrivilegeViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ALL_TABLE_LIKE, [
    'TRUNCATE',
    'REFERENCES',
    'TRIGGER',
  ]);
  return toViolations('dangerous-relation-privilege', holdings, '');
}

/** A materialised view stores rows of every organisation and cannot carry row-level security. */
export async function materialisedViewViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ['m'], ['SELECT']);
  return toViolations(
    'materialised-view-readable',
    holdings,
    ' (a materialised view has no row-level security; read a table with row-level security instead)',
  );
}

/** A view without security_invoker reads and writes with its owner's policies, not the caller's. */
export async function viewViolations(context: CatalogueContext): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ['v'], DATA_PRIVILEGES);
  const invoker = await context.pool.query<{ object: string }>(
    `select n.nspname || '.' || c.relname as object
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'v' and ${APPLICATION_SCHEMA}
        and exists (select 1 from pg_options_to_table(c.reloptions) o
                     where o.option_name = 'security_invoker' and o.option_value::boolean)`,
  );
  const safe = new Set(invoker.rows.map((row) => row.object));
  return holdings
    .filter((holding) => !safe.has(holding.object))
    .map((holding) => ({ object: holding.object, holders: holdersOf(holding) }))
    .map(({ object, holders }) => ({
      object,
      rule: 'view-without-security-invoker',
      detail: `${holders.join(', ')} can use a view that runs as its owner: ALTER VIEW ${object} SET (security_invoker = true)`,
    }));
}

/** Row-level security does not apply to foreign tables. */
export async function foreignTableViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ['f'], DATA_PRIVILEGES);
  return toViolations(
    'foreign-table-granted',
    holdings,
    ' (a foreign table has no row-level security)',
  );
}

/**
 * SELECT on a sequence exposes another organisation's volume and UPDATE can rewind it. USAGE, which a
 * column default needs, is allowed.
 */
export async function sequenceViolations(context: CatalogueContext): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ['S'], ['SELECT', 'UPDATE']);
  return toViolations(
    'sequence-privilege',
    holdings,
    ' (grant USAGE only, on a sequence shared by all organisations)',
  );
}

/** The catalogue's grants on a table, other than the owner's own, as "role:PRIVILEGE(column)". */
async function grantsOn(context: CatalogueContext, tables: readonly string[]) {
  const { rows } = await context.pool.query<{ object: string; grant: string }>(
    `with acl as (
       select c.oid, c.relowner, null::text as column_name, x.*
         from pg_class c, aclexplode(c.relacl) as x
       union all
       select c.oid, c.relowner, a.attname::text, x.*
         from pg_class c join pg_attribute a on a.attrelid = c.oid, aclexplode(a.attacl) as x
     )
     select name as object,
            coalesce(pg_get_userbyid(nullif(acl.grantee, 0))::text, 'PUBLIC') || ':' ||
            acl.privilege_type || coalesce('(' || acl.column_name || ')', '') as grant
       from unnest($1::text[]) as name
       join acl on acl.oid = to_regclass(name) and acl.grantee <> acl.relowner`,
    [tables],
  );
  return rows;
}

/**
 * A table without row-level security is reached only through reviewed definer functions, or by
 * exactly the grants reviewed for it.
 */
export async function allowlistedTableViolations(
  context: CatalogueContext,
  noRlsTables: Readonly<Record<string, string>>,
  reviewedGrants: Readonly<Record<string, readonly string[]>>,
): Promise<IsolationViolation[]> {
  const isReviewed = (object: string, grant: string): boolean =>
    reviewedGrants[object]?.includes(grant) === true;
  const holdings = await findHoldings(context, ['r', 'p'], DATA_PRIVILEGES);
  // What a runtime role can reach beyond the reviewed grants, by any path.
  const reachable = holdings
    .filter((holding) => holding.object in noRlsTables)
    .map((holding) => ({
      object: holding.object,
      sources: holding.sources.filter(
        (source) =>
          !source.holders.every((holder) =>
            (reviewedGrants[holding.object] ?? []).some((grant) =>
              grant.startsWith(`${holder}:${source.privilege}`),
            ),
          ),
      ),
    }))
    .filter((holding) => holding.sources.length > 0);
  // What the catalogue records that nobody reviewed, including a wider form of a reviewed grant.
  const recorded = (await grantsOn(context, Object.keys(noRlsTables))).filter(
    ({ object, grant }) => !isReviewed(object, grant),
  );
  const listed = new Set(reachable.map((holding) => holding.object));
  const unreviewed: IsolationViolation[] = [...new Set(recorded.map(({ object }) => object))]
    .filter((object) => !listed.has(object))
    .map((object) => ({
      object,
      rule: 'allowlisted-table-granted',
      detail: `unreviewed grant: ${recorded
        .filter((row) => row.object === object)
        .map((row) => row.grant)
        .join(', ')}`,
    }));
  const existing = await context.pool.query<{ object: string }>(
    `select name as object from unnest($1::text[]) as name where to_regclass(name) is not null`,
    [Object.keys(noRlsTables)],
  );
  const present = new Set(existing.rows.map((row) => row.object));
  const missing: IsolationViolation[] = Object.keys(noRlsTables)
    .filter((table) => !present.has(table))
    .map((table) => ({
      object: table,
      rule: 'allowlisted-table-missing',
      detail: 'on the no-RLS allow-list but not in the database: delete the entry',
    }));
  return [...toViolations('allowlisted-table-granted', reachable, ''), ...unreviewed, ...missing];
}
