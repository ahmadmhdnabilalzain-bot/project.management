import { APPLICATION_SCHEMA, REACH_CTE, reachParameters } from './catalogue.js';
import type { CatalogueContext } from './catalogue.js';
import { grantedJoin, groupByObject, revokeAdvice, SOURCE_COLUMNS } from './privileges.js';
import type { PrivilegeSource } from './privileges.js';
import type { IsolationViolation } from './types.js';

/** Predefined roles that reach the server's files and programs, outside every table rule. */
const SERVER_ACCESS_ROLES = [
  'pg_execute_server_program',
  'pg_read_server_files',
  'pg_write_server_files',
];

/** The migrator's bookkeeping; a runtime role has no business in it. */
const PRIVATE_SCHEMA = 'drizzle';

/**
 * Attributes and memberships that step outside row-level security or the reviewed roles, held
 * directly or through SET ROLE.
 */
export async function privilegedRoleViolations({
  pool,
  runtimeRoles,
}: CatalogueContext): Promise<IsolationViolation[]> {
  const { rows } = await pool.query<{ login: string; found: string[] }>(
    `select login.rolname as login,
            array_agg(attribute.name || ' through ' || role.rolname
                      order by attribute.name, role.rolname) as found
       from pg_roles login
       join pg_roles role on pg_has_role(login.oid, role.oid, 'MEMBER')
      cross join lateral (values
              (role.rolsuper, 'SUPERUSER'),
              (role.rolbypassrls, 'BYPASSRLS'),
              (role.rolcreaterole, 'CREATEROLE'),
              (role.rolcreatedb, 'CREATEDB'),
              (role.rolreplication, 'REPLICATION'),
              (role.rolname = any ($2::text[]), 'server access')
            ) as attribute(held, name)
      where login.rolname = any ($1::text[]) and attribute.held
        -- a superuser is a member of every role; report its own attributes only
        and (not login.rolsuper or role.oid = login.oid)
      group by 1
      order by 1`,
    [runtimeRoles, SERVER_ACCESS_ROLES],
  );
  return rows.map(({ login, found }) => ({
    object: login,
    rule: 'runtime-role-privileged',
    detail: `has ${found.join(', ')}: remove the attribute with ALTER ROLE, or revoke the membership`,
  }));
}

/** An owner can drop policies, disable row-level security and grant to anyone. */
export async function ownedObjectViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const { rows } = await context.pool.query<{
    object: string;
    owner: string;
    holders: string[];
  }>(
    `with ${REACH_CTE}
     select o.type || ' ' || o.identity as object,
            owner.rolname as owner,
            array_agg(distinct reach.principal order by reach.principal) as holders
       from pg_shdepend d
       join pg_roles owner on d.refclassid = 'pg_authid'::regclass and d.refobjid = owner.oid
       join reach on reach.role = owner.rolname
      cross join lateral pg_identify_object(d.classid, d.objid, d.objsubid) as o
      where d.deptype = 'o'
        and d.dbid in (0, (select oid from pg_database where datname = current_database()))
        and coalesce(o.schema, '') not like 'pg\\_%'
      group by 1, 2
      order by 1`,
    reachParameters(context),
  );
  return rows.map(({ object, owner, holders }) => ({
    object,
    rule: 'runtime-role-owns-object',
    detail: `owned by ${owner}, which ${holders.join(', ')} can act as: change the owner to the schema owner`,
  }));
}

/** A role that can create schemas or objects owns them, outside every migration and review. */
export async function createViolations(context: CatalogueContext): Promise<IsolationViolation[]> {
  const schemas = await context.pool.query<PrivilegeSource>(
    `with ${REACH_CTE}
     select n.nspname as object, 'CREATE' as privilege, ${SOURCE_COLUMNS}
       from pg_namespace n
      cross join reach
       ${grantedJoin('select * from aclexplode(n.nspacl)', "'CREATE'")}
      where ${APPLICATION_SCHEMA} and has_schema_privilege(reach.role, n.oid, 'CREATE')
      group by 1
      order by 1`,
    reachParameters(context),
  );
  const database = await context.pool.query<PrivilegeSource>(
    `with ${REACH_CTE}
     select db.datname as object, 'CREATE' as privilege, ${SOURCE_COLUMNS}
       from pg_database db
      cross join reach
       ${grantedJoin('select * from aclexplode(db.datacl)', "'CREATE'")}
      where db.datname = current_database()
        and has_database_privilege(reach.role, db.oid, 'CREATE')
      group by 1`,
    reachParameters(context),
  );
  return [...createAdvice(schemas.rows, 'SCHEMA'), ...createAdvice(database.rows, 'DATABASE')];
}

function createAdvice(
  sources: readonly PrivilegeSource[],
  kind: 'SCHEMA' | 'DATABASE',
): IsolationViolation[] {
  return groupByObject(sources).map((holding) => ({
    object: holding.object,
    rule: 'runtime-role-can-create',
    detail: revokeAdvice(holding, `${kind} ${holding.object}`),
  }));
}

/** Without USAGE nothing inside a schema is reachable, whatever its objects grant. */
export async function privateSchemaViolations(
  context: CatalogueContext,
): Promise<IsolationViolation[]> {
  const { rows } = await context.pool.query<PrivilegeSource>(
    `with ${REACH_CTE}
     select n.nspname as object, 'USAGE' as privilege, ${SOURCE_COLUMNS}
       from pg_namespace n
      cross join reach
       ${grantedJoin('select * from aclexplode(n.nspacl)', "'USAGE'")}
      where n.nspname = $3 and has_schema_privilege(reach.role, n.oid, 'USAGE')
      group by 1`,
    [...reachParameters(context), PRIVATE_SCHEMA],
  );
  return groupByObject(rows).map((holding) => ({
    object: holding.object,
    rule: 'runtime-role-uses-private-schema',
    detail: revokeAdvice(holding, `SCHEMA ${holding.object}`),
  }));
}
