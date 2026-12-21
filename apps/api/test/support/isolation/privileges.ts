import {
  APPLICATION_SCHEMA,
  REACH_CTE,
  reachParameters,
  type CatalogueContext,
} from './catalogue.js';

/** A relation on which a runtime role or PUBLIC holds at least one of the asked privileges. */
export interface Holding {
  readonly object: string;
  readonly privileges: string[];
  readonly holders: string[];
}

export type RelationKind = 'r' | 'p' | 'v' | 'm' | 'f' | 'S';

/**
 * One row per relation of the given kinds on which the privileges are reachable, whether granted
 * directly, to PUBLIC, to a role the login belongs to, or on a single column.
 */
export async function findHoldings(
  context: CatalogueContext,
  kinds: readonly RelationKind[],
  privileges: readonly string[],
): Promise<Holding[]> {
  const { rows } = await context.pool.query<Holding>(
    `with ${REACH_CTE}
     select n.nspname || '.' || c.relname as object,
            array_agg(distinct wanted.privilege order by wanted.privilege) as privileges,
            array_agg(distinct reach.principal order by reach.principal) as holders
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      cross join reach
      cross join unnest($4::text[]) as wanted(privilege)
      where c.relkind::text = any ($3::text[]) and ${APPLICATION_SCHEMA}
        and case
              when c.relkind = 'S' then has_sequence_privilege(reach.role, c.oid, wanted.privilege)
              when wanted.privilege in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                then has_any_column_privilege(reach.role, c.oid, wanted.privilege)
              else has_table_privilege(reach.role, c.oid, wanted.privilege)
            end
      group by 1
      order by 1`,
    [...reachParameters(context), kinds, privileges],
  );
  return rows;
}

/** `pm_app holds TRUNCATE: REVOKE TRUNCATE ON public.projects FROM pm_app`. */
export function revokeAdvice({ object, privileges, holders }: Holding): string {
  const held = privileges.join(', ');
  const who = holders.join(', ');
  return `${who} holds ${held}: REVOKE ${held} ON ${object} FROM ${who}`;
}
