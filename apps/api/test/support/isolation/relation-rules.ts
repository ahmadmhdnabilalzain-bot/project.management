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

/** A table without row-level security is reached only through reviewed definer functions. */
export async function allowlistedTableViolations(
  context: CatalogueContext,
  noRlsTables: Readonly<Record<string, string>>,
): Promise<IsolationViolation[]> {
  const holdings = await findHoldings(context, ['r', 'p'], DATA_PRIVILEGES);
  const granted = holdings.filter((holding) => holding.object in noRlsTables);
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
  return [...toViolations('allowlisted-table-granted', granted, ''), ...missing];
}
