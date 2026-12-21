import { APPLICATION_SCHEMA, PUBLIC, REACH_CTE, reachParameters } from './catalogue.js';
import type { CatalogueContext } from './catalogue.js';

/** Who reaches one privilege on one object, and where the right comes from. */
export interface PrivilegeSource {
  readonly object: string;
  readonly privilege: string;
  /** Runtime roles, or PUBLIC, that hold it. */
  readonly holders: string[];
  /** Grantees in the object's ACL: a holder itself, a role it belongs to, or `PUBLIC`. */
  readonly grantees: string[];
  /** Roles other than the holder through which it is held. */
  readonly roles: string[];
}

/** Every reachable privilege on one object. */
export interface Holding {
  readonly object: string;
  readonly sources: readonly PrivilegeSource[];
}

export type RelationKind = 'r' | 'p' | 'v' | 'm' | 'f' | 'S';

/**
 * SQL joining each `reach` row to the ACL entries that give it `privilege`, as `granted.grantee`.
 * The column is null when the right has no ACL entry: ownership or a predefined role.
 *
 * @param acl A query returning `aclitem` rows, as `aclexplode` yields them.
 */
export function grantedJoin(acl: string, privilege: string): string {
  return `left join lateral (
    select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end as grantee
      from (${acl}) as a
     where a.privilege_type = ${privilege}
       and (a.grantee = 0 or pg_get_userbyid(a.grantee) = reach.role)
  ) as granted on true`;
}

/** The select list matching `PrivilegeSource`, without `object` and `privilege`. */
export const SOURCE_COLUMNS = `
  array_agg(distinct reach.principal order by reach.principal) as holders,
  array_remove(array_agg(distinct granted.grantee), null) as grantees,
  array_remove(array_agg(distinct nullif(nullif(reach.role, reach.principal), '${PUBLIC}')), null)
    as roles`;

export function groupByObject(sources: readonly PrivilegeSource[]): Holding[] {
  const byObject = new Map<string, PrivilegeSource[]>();
  for (const source of sources) {
    byObject.set(source.object, [...(byObject.get(source.object) ?? []), source]);
  }
  return [...byObject].map(([object, found]) => ({ object, sources: found }));
}

/**
 * One entry per relation of the given kinds on which the privileges are reachable, whether granted
 * directly, to PUBLIC, to a role the login belongs to, or on a single column.
 */
export async function findHoldings(
  context: CatalogueContext,
  kinds: readonly RelationKind[],
  privileges: readonly string[],
): Promise<Holding[]> {
  const columnAndTableAcl = `select * from aclexplode(c.relacl)
     union all
     select column_acl.* from pg_attribute att, aclexplode(att.attacl) as column_acl
      where att.attrelid = c.oid`;
  const { rows } = await context.pool.query<PrivilegeSource>(
    `with ${REACH_CTE}
     select n.nspname || '.' || c.relname as object, wanted.privilege, ${SOURCE_COLUMNS}
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      cross join reach
      cross join unnest($4::text[]) as wanted(privilege)
       ${grantedJoin(columnAndTableAcl, 'wanted.privilege')}
      where c.relkind::text = any ($3::text[]) and ${APPLICATION_SCHEMA}
        and case
              when c.relkind = 'S' then has_sequence_privilege(reach.role, c.oid, wanted.privilege)
              when wanted.privilege in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                then has_any_column_privilege(reach.role, c.oid, wanted.privilege)
              else has_table_privilege(reach.role, c.oid, wanted.privilege)
            end
      group by 1, 2
      order by 1, 2`,
    [...reachParameters(context), kinds, privileges],
  );
  return groupByObject(rows);
}

const unique = (values: readonly string[]): string[] => [...new Set(values)].sort();

export const holdersOf = ({ sources }: Holding): string[] =>
  unique(sources.flatMap((source) => source.holders));

/**
 * `pm_app holds TRUNCATE through writers: REVOKE TRUNCATE ON public.projects FROM writers`. The
 * statement names the role that carries the grant; without an ACL entry it removes the membership.
 *
 * @param target The object as GRANT names it, for example `public.projects` or `SCHEMA public`.
 */
export function revokeAdvice(holding: Holding, target: string): string {
  const holders = holdersOf(holding);
  const privileges = unique(holding.sources.map((source) => source.privilege)).join(', ');
  const grantees = unique(holding.sources.flatMap((source) => source.grantees));
  const memberships = unique(
    holding.sources.flatMap((source) => (source.grantees.length === 0 ? source.roles : [])),
  );
  const through = unique([
    ...grantees.filter((grantee) => grantee !== 'PUBLIC' && !holders.includes(grantee)),
    ...memberships,
  ]);
  const fixes = [
    grantees.length > 0 ? `REVOKE ${privileges} ON ${target} FROM ${grantees.join(', ')}` : '',
    memberships.length > 0 ? `REVOKE ${memberships.join(', ')} FROM ${holders.join(', ')}` : '',
  ].filter((fix) => fix !== '');
  const verb = holders.length === 1 ? 'holds' : 'hold';
  const via = through.length > 0 ? ` through ${through.join(', ')}` : '';
  const fix = fixes.length > 0 ? fixes.join('; ') : 'change the owner to the schema owner';
  return `${holders.join(', ')} ${verb} ${privileges}${via}: ${fix}`;
}
