import { REACH_CTE, reachParameters, type CatalogueContext } from './catalogue.js';
import type { IsolationViolation } from './types.js';

/**
 * A default privilege grants on objects that do not exist yet, so no reviewer sees the grant next
 * to the table it opens. PostgreSQL's built-in PUBLIC rights on new functions and types are not
 * reported: definer functions have their own rule.
 */
export async function defaultPrivilegeViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const { rows } = await context.pool.query<{
    object: string;
    privileges: string[];
    holders: string[];
    grantees: string[];
  }>(
    `with ${REACH_CTE}
     select case d.defaclobjtype
              when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
              when 'T' then 'types' when 'n' then 'schemas' else 'large objects'
            end || ' created by ' || owner.rolname ||
              coalesce(' in ' || n.nspname, '') as object,
            array_agg(distinct acl.privilege_type order by acl.privilege_type) as privileges,
            array_agg(distinct reach.principal order by reach.principal) as holders,
            array_agg(distinct coalesce(grantee.rolname::text, 'PUBLIC')) as grantees
       from pg_default_acl d
       join pg_roles owner on owner.oid = d.defaclrole
       left join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral aclexplode(d.defaclacl) as acl
       left join pg_roles grantee on grantee.oid = acl.grantee
       join reach on reach.role = coalesce(grantee.rolname, 'public')
      where not (d.defaclnamespace = 0 and acl.grantee = 0
                 and (d.defaclobjtype, acl.privilege_type) in (('f', 'EXECUTE'), ('T', 'USAGE')))
      group by 1
      order by 1`,
    reachParameters(context),
  );
  return rows.map(({ object, privileges, holders, grantees }) => ({
    object,
    rule: 'default-privilege-grant',
    detail: `${holders.join(', ')} would get ${privileges.join(', ')}: ALTER DEFAULT PRIVILEGES ... REVOKE ${privileges.join(', ')} FROM ${grantees.join(', ')} and grant on each object in its migration`,
  }));
}
